using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;

sealed record ReportingKeyInfo(Guid Id, string Name, string Source, long CreatedAt, long? LastUsedAt);
sealed record IssuedReportingKey(ReportingKeyInfo Key, string Token)
{
    public override string ToString() => Key.ToString();
}
sealed record ReportingIdentity(string Owner, string Source, Guid Id);

sealed class ReportingKeys(CerebroDbContext db)
{
    const int KeyLimit = 20;
    const string Prefix = "cbr_";
    static readonly Guid LegacyId = new("939f21a3-6a49-4d08-9253-16aed5b22801");

    // The single pre-tenancy credential has no embedded lookup ID. Never
    // recreate it on restart, even after rotation removes its original row.
    public Task ImportLegacyAsync(string owner, string token, CancellationToken ct) =>
        WithOwnerLockAsync(owner, async cancellation =>
        {
            var workspace = await db.Workspaces.SingleAsync(w => w.Owner == owner, cancellation);
            if (workspace.LegacyImported) return false;
            if (string.IsNullOrWhiteSpace(token) || token.Length is < 32 or > 512 || token.Trim() != token || token.Any(char.IsControl))
                throw new InvalidOperationException("Invalid legacy reporting key.");
            if (await db.Workspaces.AnyAsync(w => w.LegacyImported, cancellation))
                throw new InvalidOperationException("Cannot reassign the legacy reporting key.");
            if (await db.ReportingKeys.CountAsync(k => k.Owner == owner, cancellation) >= KeyLimit)
                throw new Conflict("Reporting key limit reached.");
            db.Add(new ReportingKeyRow
            {
                Id = LegacyId,
                Owner = owner,
                Name = "Original Mac",
                Source = "Local",
                CreatedAt = DateTimeOffset.UtcNow.ToUnixTimeSeconds(),
                TokenHash = SHA256.HashData(Encoding.UTF8.GetBytes(token))
            });
            workspace.LegacyImported = true;
            await db.SaveChangesAsync(cancellation);
            return true;
        }, ct);

    public Task<ReportingKeyInfo[]> ListAsync(string owner, CancellationToken ct) =>
        db.ReportingKeys.Where(k => k.Owner == owner)
            .OrderByDescending(k => k.CreatedAt).ThenBy(k => k.Name)
            .Select(k => new ReportingKeyInfo(k.Id, k.Name, k.Source, k.CreatedAt, k.LastUsedAt))
            .ToArrayAsync(ct);

    public async Task<IssuedReportingKey> CreateAsync(string owner, string name, string source, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(name) || name.Trim().Length > 64 || name.Any(char.IsControl))
            throw new ArgumentException("Choose a name of 1 to 64 characters.");
        if (source is not ("Local" or "Cloud"))
            throw new ArgumentException("Choose Local or Cloud.");
        return await IssueAsync(owner, null, name.Trim(), source, ct)
            ?? throw new InvalidOperationException("Key creation failed.");
    }

    public Task<IssuedReportingKey?> RotateAsync(string owner, Guid id, CancellationToken ct) =>
        IssueAsync(owner, id, null, null, ct);

    Task<IssuedReportingKey?> IssueAsync(string owner, Guid? replaced, string? name, string? source, CancellationToken ct)
    {
        // Reuse the issued identity only within this execution strategy. A connection
        // failure during commit can otherwise create two keys or lose the only copy.
        var id = Guid.NewGuid();
        var token = $"{Prefix}{id:N}.{RandomNumberGenerator.GetHexString(64)}";
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(token));
        return WithOwnerLockAsync<IssuedReportingKey?>(owner, async cancellation =>
        {
            var keys = db.ReportingKeys.Where(k => k.Owner == owner);
            var prior = await keys.SingleOrDefaultAsync(k => k.Id == id, cancellation);
            if (prior != null)
            {
                if (!CryptographicOperations.FixedTimeEquals(hash, prior.TokenHash))
                    throw new Conflict("Key already exists.");
                return Issued(prior, token);
            }
            if (replaced is Guid oldId)
            {
                var old = await keys.SingleOrDefaultAsync(k => k.Id == oldId, cancellation);
                if (old == null) return null;
                name = old.Name;
                source = old.Source;
                db.Remove(old);
            }
            else
            {
                if (await keys.CountAsync(cancellation) >= KeyLimit)
                    throw new Conflict($"Revoke an existing key before creating more than {KeyLimit}.");
                if (await keys.AnyAsync(k => k.Name == name, cancellation))
                    throw new Conflict("A reporting key already uses this name.");
            }
            var row = new ReportingKeyRow
            {
                Id = id,
                Name = name ?? throw new InvalidOperationException("Missing key name."),
                Source = source ?? throw new InvalidOperationException("Missing key source."),
                Owner = owner,
                TokenHash = hash,
                CreatedAt = DateTimeOffset.UtcNow.ToUnixTimeSeconds()
            };
            db.Add(row);
            await db.SaveChangesAsync(cancellation);
            return Issued(row, token);
        }, ct);
    }

    static IssuedReportingKey Issued(ReportingKeyRow row, string token) =>
        new(new(row.Id, row.Name, row.Source, row.CreatedAt, row.LastUsedAt), token);

    public Task<bool> RevokeAsync(string owner, Guid id, CancellationToken ct) =>
        WithOwnerLockAsync(owner, async cancellation =>
            await db.ReportingKeys.Where(k => k.Owner == owner && k.Id == id).ExecuteDeleteAsync(cancellation) == 1, ct);

    Task<T> WithOwnerLockAsync<T>(string owner, Func<CancellationToken, Task<T>> work, CancellationToken ct) =>
        db.Database.CreateExecutionStrategy().ExecuteAsync(async cancellation =>
        {
            db.ChangeTracker.Clear();
            await using var tx = await db.Database.BeginTransactionAsync(cancellation);
            await db.LockOwnerAsync(owner, cancellation);
            var result = await work(cancellation);
            await tx.CommitAsync(cancellation);
            return result;
        }, ct);

    public async Task<ReportingIdentity?> AuthenticateAsync(string token, CancellationToken ct)
    {
        // The identifier only selects a candidate. Owner and source always come
        // from the matching credential, never the event or request headers.
        if (token.Length is < 32 or > 512) return null;
        var id = LegacyId;
        if (token.Length == Prefix.Length + 32 + 1 + 64 && token.StartsWith(Prefix, StringComparison.Ordinal)
            && token[Prefix.Length + 32] == '.' && Guid.TryParseExact(token.AsSpan(Prefix.Length, 32), "N", out var parsed))
            id = parsed;
        var key = await db.ReportingKeys.AsNoTracking().SingleOrDefaultAsync(k => k.Id == id, ct);
        if (key == null || !CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(token)), key.TokenHash))
            return null;
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        // Rate-limit this metadata write without caching the authentication decision.
        if (key.LastUsedAt == null || key.LastUsedAt < now)
            await db.ReportingKeys.Where(k => k.Owner == key.Owner && k.Id == id && (k.LastUsedAt == null || k.LastUsedAt < now))
                .ExecuteUpdateAsync(update => update.SetProperty(k => k.LastUsedAt, now), ct);
        return new ReportingIdentity(key.Owner, key.Source, id);
    }
}
