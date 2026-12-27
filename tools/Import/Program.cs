using Microsoft.Data.SqlClient;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

if (args is not [var file, var owner] || !File.Exists(file))
{
    Console.Error.WriteLine("Usage: Import <source-file> <owner>");
    return 2;
}
var connectionString = Environment.GetEnvironmentVariable("ConnectionStrings__cerebro");
if (string.IsNullOrWhiteSpace(connectionString))
{
    Console.Error.WriteLine("Set ConnectionStrings__cerebro to the destination SQL Server database.");
    return 2;
}

await using var source = new SqliteConnection(new SqliteConnectionStringBuilder
{
    DataSource = Path.GetFullPath(file), Mode = SqliteOpenMode.ReadOnly, Pooling = false
}.ToString());
await source.OpenAsync();
using var snapshot = source.BeginTransaction(deferred: true);

SqliteCommand Query(string sql)
{
    var cmd = source.CreateCommand();
    cmd.Transaction = snapshot;
    cmd.CommandText = sql;
    return cmd;
}

long Scalar(string sql)
{
    using var cmd = Query(sql);
    return cmd.ExecuteScalar() is long value ? value : throw new InvalidDataException("Missing snapshot value.");
}

if (Scalar("SELECT COUNT(*) FROM projects WHERE path=''") != 1 ||
    Scalar("SELECT COUNT(*) FROM display_settings WHERE id=1") != 1)
    throw new InvalidDataException("Snapshot is missing the default project or display settings.");
var workspace = new WorkspaceRow
{
    Owner = owner,
    LastTicket = checked((int)Scalar("SELECT COALESCE(MAX(id),0) FROM tickets")),
    ShowCacheReads = Scalar("SELECT showCacheReads FROM display_settings WHERE id=1") switch
    {
        0 => false,
        1 => true,
        _ => throw new InvalidDataException("Invalid cache display preference.")
    }
};

await using var db = new CerebroDbContext(new DbContextOptionsBuilder<CerebroDbContext>()
    .UseSqlServer(connectionString).Options);
await db.Database.MigrateAsync();
await using var tx = await db.Database.BeginTransactionAsync();
await db.LockOwnerAsync(owner, CancellationToken.None);

var sessions = db.Sessions.Where(x => x.Owner == owner);
var usage = db.Usage.Where(x => x.Owner == owner);
var samples = db.UsageSamples.Where(x => x.Owner == owner);
if (await db.Workspaces.AnyAsync(x => x.Owner == owner) ||
    await db.Projects.AnyAsync(x => x.Owner == owner) ||
    await db.Tickets.AnyAsync(x => x.Owner == owner) ||
    await sessions.AnyAsync() || await usage.AnyAsync() || await samples.AnyAsync() ||
    await db.SessionLinks.AnyAsync(x => x.Owner == owner) ||
    await db.Quotas.AnyAsync(x => x.Owner == owner) ||
    await db.Events.AnyAsync(x => x.Owner == owner))
    throw new InvalidOperationException("The destination workspace already contains data.");

db.Add(workspace);
await db.SaveChangesAsync();

// The list of columns comes from the destination model. A source file cannot supply
// the owner or choose a destination column. Preserve row order for event and link identities.
async Task CopyAsync<T>(string table, IQueryable<T> destination) where T : class
{
    var entity = db.Model.FindEntityType(typeof(T)) ?? throw new InvalidOperationException("Unknown table.");
    var columns = entity.GetProperties().Select(p => p.Name)
        .Where(name => name != "Owner" && name != "Sequence")
        .Where(name => table != "sessions" || name is not ("MetadataAt" or "RunStarted"))
        .Where(name => table != "usage_samples" || name != "Model").ToArray();
    using var command = Query($"SELECT $owner, {string.Join(", ", columns.Select(name => $"[{name}]"))} FROM [{table}] ORDER BY rowid");
    command.Parameters.AddWithValue("$owner", owner);
    using var bulk = new SqlBulkCopy((SqlConnection)db.Database.GetDbConnection(),
        SqlBulkCopyOptions.CheckConstraints | SqlBulkCopyOptions.KeepNulls, (SqlTransaction)tx.GetDbTransaction())
    {
        DestinationTableName = $"[{entity.GetTableName()}]",
        BatchSize = 2000,
        BulkCopyTimeout = 300
    };
    bulk.ColumnMappings.Add(0, "Owner");
    for (var i = 0; i < columns.Length; i++) bulk.ColumnMappings.Add(i + 1, columns[i]);
    await using (var rows = await command.ExecuteReaderAsync())
        await bulk.WriteToServerAsync(rows);
    var count = Scalar($"SELECT COUNT(*) FROM [{table}]");
    if (count != await destination.LongCountAsync())
        throw new InvalidDataException($"Row count mismatch in {table}.");
    Console.WriteLine($"Verified {count} rows in {table}.");
}

await CopyAsync("projects", db.Projects.Where(x => x.Owner == owner));
await CopyAsync("tickets", db.Tickets.Where(x => x.Owner == owner));
await CopyAsync("sessions", sessions);
await CopyAsync("session_links", db.SessionLinks.Where(x => x.Owner == owner));
await CopyAsync("usage", usage);
await CopyAsync("usage_samples", samples);
await CopyAsync("events", db.Events.Where(x => x.Owner == owner));
await CopyAsync("quotas", db.Quotas.Where(x => x.Owner == owner));

var stored = await db.Workspaces.AsNoTracking().SingleAsync(x => x.Owner == owner);
if (stored.LastTicket != workspace.LastTicket || stored.ShowCacheReads != workspace.ShowCacheReads)
    throw new InvalidDataException("Workspace settings mismatch.");
var gross = await sessions.SumAsync(x => x.Tokens);
if (gross != Scalar("SELECT COALESCE(SUM(tokens),0) FROM sessions") ||
    await usage.SumAsync(x => x.Tokens) != Scalar("SELECT COALESCE(SUM(tokens),0) FROM usage") ||
    await samples.SumAsync(x => x.Tokens) != Scalar("SELECT COALESCE(SUM(tokens),0) FROM usage_samples"))
    throw new InvalidDataException("Gross token total mismatch.");
await tx.CommitAsync();
Console.WriteLine($"Committed workspace with {gross} gross session tokens.");
return 0;
