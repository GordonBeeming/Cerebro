using Microsoft.EntityFrameworkCore;
using System.Text.Json;

record Quota(string Name, double Used, long? Reset);
record Change(string Kind, string Key, int Ticket = 0, string? Title = null, string? Path = null,
    string? Status = null, string? Agent = null, string? Session = null, string? Source = null,
    long? Tokens = null, bool Ended = false, Dictionary<string, string>? Workflow = null,
    int? Version = null, string? ConversationId = null, string? Model = null,
    string? Branch = null, string? TurnId = null, string? Event = null, string? ParentId = null, Quota[]? Limits = null,
    Dictionary<long, long>? History = null, long? Started = null, long? CacheReadTokens = null,
    long? ContextTokens = null, long? ContextWindow = null, bool? ShowCacheReads = null, string? Summary = null,
    long? OccurredAt = null, long? RunStarted = null, string? Repository = null, bool Baseline = false);

sealed class Store(CerebroDbContext db)
{
    static readonly string[] Stages = ["New", "Building", "Merging", "Done"];
    const int PreviousUsageMinutes = 62;
    const int RecentUsageSeconds = 95;

    public async Task EnsureWorkspaceAsync(string owner, CancellationToken ct)
    {
        if (await db.Workspaces.AnyAsync(w => w.Owner == owner, ct)) return;
        await InTransactionAsync(owner, false, () => WorkspaceAsync(owner, ct), ct);
    }

    async Task<WorkspaceRow> WorkspaceAsync(string owner, CancellationToken ct)
    {
        var existing = await db.Workspaces.FindAsync([owner], ct);
        if (existing != null) return existing;
        db.Add(new ProjectRow { Owner = owner, Path = "" });
        return db.Add(new WorkspaceRow { Owner = owner }).Entity;
    }

    public Task<object> StateAsync(string owner, CancellationToken ct) =>
        InTransactionAsync<object>(owner, true, async () =>
        {
            var snapshotAtMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var now = snapshotAtMs / 1000;
            var firstMinute = now / 60 - PreviousUsageMinutes;
            var sessions = db.Sessions.Where(s => s.Owner == owner);
            var minutes = from u in db.Usage
                          join s in sessions on new { u.Owner, u.Agent, u.Source, u.Session }
                              equals new { s.Owner, s.Agent, s.Source, s.Session }
                          where u.Owner == owner && u.Minute >= firstMinute && u.Minute <= now / 60
                          group u by new { u.Minute, u.Agent, s.Ticket, s.Path } into g
                          select new
                          {
                              g.Key.Minute,
                              g.Key.Agent,
                              g.Key.Ticket,
                              g.Key.Path,
                              tokens = g.Sum(u => u.Tokens),
                              fresh = g.Max(u => u.Fresh) != null ? g.Sum(u => u.Fresh) : null
                          };
            var seconds = from u in db.UsageSamples
                          join s in sessions on new { u.Owner, u.Agent, u.Source, u.Session }
                              equals new { s.Owner, s.Agent, s.Source, s.Session }
                          where u.Owner == owner && u.Second >= firstMinute * 60 && u.Second <= now
                          select new
                          {
                              u.Second,
                              u.Model,
                              u.Agent,
                              u.Session,
                              u.Source,
                              s.Ticket,
                              s.Path,
                              s.Ended,
                              u.Tokens,
                              u.Fresh,
                              u.Cache
                          };
            var projects = await db.Projects.Where(p => p.Owner == owner)
                .Select(p => new { p.Path, p.Workflow, p.Version }).ToListAsync(ct);
            if (projects.Count == 0) projects.Add(new { Path = "", Workflow = (string?)null, Version = 1 });
            return new
            {
                now,
                snapshotAtMs,
                showCacheReads = await db.Workspaces.Where(w => w.Owner == owner)
                    .Select(w => w.ShowCacheReads).SingleOrDefaultAsync(ct),
                quotas = await db.Quotas.Where(q => q.Owner == owner)
                    .Select(q => new { q.Agent, q.Data, q.Sampled }).ToListAsync(ct),
                projects,
                tickets = await db.Tickets.Where(t => t.Owner == owner).OrderByDescending(t => t.Id)
                    .Select(t => new { t.Id, t.Title, t.Path, t.Status, t.Version }).ToListAsync(ct),
                sessions = await sessions.OrderByDescending(s => s.Updated).Select(s => new
                {
                    s.Ticket,
                    s.Agent,
                    s.Source,
                    s.Session,
                    s.Tokens,
                    s.Updated,
                    ended = s.Ended ? 1 : 0,
                    s.Started,
                    s.RunStarted,
                    s.Path,
                    s.ConversationId,
                    s.Model,
                    s.Branch,
                    s.TurnId,
                    s.Event,
                    s.ParentId,
                    measured = s.Measured ? 1 : 0,
                    s.Attention,
                    s.AttentionSince,
                    s.CacheReadTokens,
                    s.ContextTokens,
                    s.ContextWindow,
                    s.Summary
                }).ToListAsync(ct),
                links = await db.SessionLinks.Where(l => l.Owner == owner).OrderBy(l => l.Sequence)
                    .Select(l => new { l.Agent, l.Source, l.Session, l.Ticket }).ToListAsync(ct),
                usage = await minutes.ToListAsync(ct),
                samples = await seconds.GroupBy(u => new { u.Second, u.Agent, u.Model, u.Ticket, u.Path })
                    .Select(g => new
                    {
                        g.Key.Second,
                        g.Key.Model,
                        g.Key.Agent,
                        g.Key.Ticket,
                        g.Key.Path,
                        tokens = g.Sum(u => u.Tokens),
                        fresh = g.Max(u => u.Fresh) != null ? g.Sum(u => u.Fresh) : null,
                        cache = g.Max(u => u.Cache) != null ? g.Sum(u => u.Cache) : null
                    }).ToListAsync(ct),
                recent = await seconds.Where(u => !u.Ended && u.Second >= now - RecentUsageSeconds + 1)
                    .Select(u => new { u.Agent, u.Source, u.Session, u.Second, u.Tokens, u.Fresh, u.Cache }).ToListAsync(ct),
                events = await db.Events.Where(e => e.Owner == owner && e.Kind != "quota" && e.Kind != "metadata")
                    .OrderByDescending(e => e.Sequence).Take(100)
                    .Select(e => new { e.Ticket, e.Kind, e.Detail, e.Time }).ToListAsync(ct)
            };
        }, ct);

    Task<T> InTransactionAsync<T>(string owner, bool readOnly, Func<Task<T>> action, CancellationToken ct) =>
        db.Database.CreateExecutionStrategy().ExecuteAsync(async cancellation =>
        {
            db.ChangeTracker.Clear();
            await using var tx = await db.Database.BeginTransactionAsync(cancellation);
            await db.LockOwnerAsync(owner, cancellation, readOnly);
            var result = await action();
            if (!readOnly) await db.SaveChangesAsync(cancellation);
            await tx.CommitAsync(cancellation);
            return result;
        }, ct);

    public Task<long> ApplyAsync(string owner, Change c, CancellationToken ct) =>
        InTransactionAsync<long>(owner, false, async () =>
        {
            var key = Required(c.Key);
            var prior = await db.Events.FindAsync([owner, key], ct);
            if (prior != null) return prior.Ticket;
            var received = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            var now = c.OccurredAt ?? received;
            if (now <= 0 || now > received + 60) throw new ArgumentException("Invalid event time.");
            var workspace = await WorkspaceAsync(owner, ct);
            var (id, detail) = await ApplyChangeAsync(workspace, c, now, ct);
            // Keep the retry key without displacing real work in the activity feed.
            var kind = c.Kind == "session" && c.Event == "Metadata" ? "metadata" : c.Kind;
            db.Add(new EventRow { Owner = owner, Key = key, Ticket = id, Kind = kind, Detail = detail, Time = now });
            return id;
        }, ct);

    async Task<(int, string)> ApplyChangeAsync(WorkspaceRow workspace, Change c, long now, CancellationToken ct)
    {
        var owner = workspace.Owner;
        if (c.Kind == "quota")
        {
            if (c.Agent is not ("Claude" or "Codex" or "Grok") || c.Limits is not { Length: > 0 and <= 32 } ||
                c.Limits.Any(l => l == null || Required(l.Name).Length == 0 || l.Used < 0 || l.Used > 10000))
                throw new ArgumentException("Invalid limits.");
            var data = JsonSerializer.Serialize(c.Limits);
            var quota = await db.Quotas.FindAsync([owner, c.Agent], ct);
            if (quota == null) db.Add(new QuotaRow { Owner = owner, Agent = c.Agent, Data = data, Sampled = now });
            else if (quota.Sampled <= now)
            {
                quota.Data = data;
                quota.Sampled = now;
            }
            return (0, "Updated quota");
        }
        if (c.Kind == "display")
        {
            workspace.ShowCacheReads = c.ShowCacheReads ?? throw new ArgumentException("Missing cache display setting.");
            return (0, workspace.ShowCacheReads ? "Show cache reads" : "Hide cache reads");
        }
        if (c.Kind == "summary")
        {
            var session = await FindSessionAsync(owner, c, ct) ?? throw new ArgumentException("Unknown session.");
            session.Summary = c.Summary == "" ? null : Required(c.Summary, 240);
            return (session.Ticket ?? 0, $"Updated summary for {session.Agent} · {session.Session}");
        }
        if (c.Kind == "session") return await ReportAsync(owner, c, now, ct);
        var projects = await ProjectsAsync(owner, ct);
        var defaults = projects.Single(p => p.Path == "");
        Dictionary<string, string> Workflow(string path) =>
            ReadWorkflow(projects.FirstOrDefault(p => p.Path == path)?.Workflow ?? defaults.Workflow);
        if (c.Kind == "workflow")
        {
            var path = c.Path == "" ? "" : ProjectPath(c.Path);
            var existing = projects.FirstOrDefault(p => p.Path == path);
            CheckVersion(c, existing?.Version ?? 0);
            var map = c.Workflow ?? ReadWorkflow(defaults.Workflow);
            if (map.Count > 24 || map.Any(pair => Required(pair.Key, 32) != pair.Key ||
                Stages.Contains(pair.Key, StringComparer.OrdinalIgnoreCase) || !Stages.Contains(pair.Value)))
                throw new ArgumentException("Use up to 24 distinct custom names mapped to core stages.");
            var affected = projects.Where(p => p.Path == path || (path == "" && p.Workflow == null))
                .Select(p => p.Path).ToArray();
            var statuses = await db.Tickets.Where(t => t.Owner == owner && affected.Contains(t.Path))
                .Select(t => t.Status).Distinct().ToListAsync(ct);
            foreach (var status in statuses) ValidateStatus(status, map);
            var project = existing ?? AddProject(owner, path, projects);
            if (existing != null) project.Version++;
            project.Workflow = c.Workflow == null ? null : JsonSerializer.Serialize(map);
            return (0, path == "" ? "Updated account defaults" : $"Configured {path}");
        }
        if (c.Kind == "create")
        {
            var path = ResolveProject(owner, ProjectPath(c.Path), projects, c.Repository);
            if (await db.Tickets.CountAsync(t => t.Owner == owner, ct) >= 2000)
                throw new Conflict("Workspace limit reached.");
            var status = ValidateStatus(c.Status ?? "New", Workflow(path));
            db.Add(new TicketRow
            {
                Owner = owner,
                Id = ++workspace.LastTicket,
                Path = path,
                Title = Required(c.Title, 180),
                Status = status
            });
            return (workspace.LastTicket, $"Created in {status}");
        }
        var ticket = await db.Tickets.FindAsync([owner, c.Ticket], ct) ?? throw new ArgumentException("Unknown ticket.");
        if (c.Kind == "move")
        {
            CheckVersion(c, ticket.Version);
            var old = ticket.Status;
            ticket.Status = ValidateStatus(c.Status, Workflow(ticket.Path));
            ticket.Version++;
            return (ticket.Id, $"{old} → {ticket.Status}");
        }
        if (c.Kind == "link")
        {
            var session = await FindSessionAsync(owner, c, ct) ?? throw new ArgumentException("Unknown session.");
            await LinkAsync(session, ticket.Id, ct);
            return (ticket.Id, $"Linked {session.Agent} · {session.Session}");
        }
        throw new ArgumentException("Unknown event kind.");
    }

    async Task<List<ProjectRow>> ProjectsAsync(string owner, CancellationToken ct)
    {
        await db.Projects.Where(p => p.Owner == owner).LoadAsync(ct);
        return db.Projects.Local.Where(p => p.Owner == owner).OrderByDescending(p => p.Path.Length).ToList();
    }

    ProjectRow AddProject(string owner, string path, List<ProjectRow> projects)
    {
        if (projects.Count >= 100) throw new Conflict("Project limit reached.");
        return db.Add(new ProjectRow { Owner = owner, Path = path }).Entity;
    }

    string ResolveProject(string owner, string path, List<ProjectRow> projects, string? repository = null, string? existingPath = null)
    {
        if (repository != null)
        {
            var root = ProjectPath(repository);
            var specific = projects.FirstOrDefault(p => p.Workflow != null && p.Path != "" && (p.Path == path || p.Path == root || path.StartsWith(p.Path + "/", StringComparison.Ordinal) || root.StartsWith(p.Path + "/", StringComparison.Ordinal)));
            if (specific != null) return specific.Path;
            if (projects.Any(p => p.Path == root)) return root;
            if (existingPath != null && projects.Count >= 100) return existingPath;
            return AddProject(owner, root, projects).Path;
        }
        return (projects.FirstOrDefault(p => p.Path != "" && (path == p.Path || path.StartsWith(p.Path + "/", StringComparison.Ordinal)))
            ?? AddProject(owner, path, projects)).Path;
    }

    ValueTask<SessionRow?> FindSessionAsync(string owner, Change c, CancellationToken ct) =>
        db.Sessions.FindAsync([owner, c.Agent, c.Source, Required(c.Session)], ct);

    async Task LinkAsync(SessionRow s, int ticket, CancellationToken ct)
    {
        s.Ticket ??= ticket;
        s.TicketAssigned = true;
        if (await db.SessionLinks.FindAsync([s.Owner, s.Agent, s.Source, s.Session, ticket], ct) == null)
            db.Add(new SessionLinkRow { Owner = s.Owner, Agent = s.Agent, Source = s.Source, Session = s.Session, Ticket = ticket });
    }

    async Task<(int, string)> ReportAsync(string owner, Change c, long now, CancellationToken ct)
    {
        if (c.Agent is not ("Claude" or "Codex" or "Antigravity" or "Grok") ||
            c.Source is not ("Local" or "Cloud") || c.Tokens is < 0 or > 100000000000)
            throw new ArgumentException("Invalid provider, source or token total.");
        if (c.Started is <= 0 || c.Started > now)
            throw new ArgumentException("Invalid session start time.");
        var ticket = c.Ticket == 0 ? null : await db.Tickets.FindAsync([owner, c.Ticket], ct)
            ?? throw new ArgumentException("Unknown ticket.");
        var s = await FindSessionAsync(owner, c, ct);
        if (s == null && c.Event == "Metadata") throw new ArgumentException("Unknown session.");
        var first = s == null;
        if (s == null)
        {
            if (await db.Sessions.CountAsync(row => row.Owner == owner, ct) >= 4000)
                throw new Conflict("Workspace limit reached.");
            var path = c.Path == null && ticket != null ? ticket.Path : ProjectPath(c.Path);
            s = new SessionRow
            {
                Owner = owner,
                Agent = c.Agent,
                Source = c.Source,
                Session = Required(c.Session),
                Path = ResolveProject(owner, path, await ProjectsAsync(owner, ct), c.Repository),
                Started = c.Started ?? now
            };
            db.Add(s);
        }
        if (c.RunStarted is <= 0 || c.RunStarted > now)
            throw new ArgumentException("Invalid run start time.");
        var freshMetadata = now >= (s.MetadataAt ?? s.Updated);
        if (!first && freshMetadata && c.Repository != null && s.Path != c.Repository)
            s.Path = ResolveProject(owner, ProjectPath(c.Path), await ProjectsAsync(owner, ct), c.Repository, s.Path);
        if (ticket != null && !s.TicketAssigned) await LinkAsync(s, ticket.Id, ct);
        static string? Field(string? value) => value == null ? null : Required(value, 200);
        var previous = s.Tokens;
        var total = c.Tokens ?? previous;
        if (total < previous) throw new Conflict("Session token totals must be cumulative.");
        if (c.CacheReadTokens < 0 || c.CacheReadTokens > total || c.ContextTokens < 0 || c.ContextWindow <= 0)
            throw new ArgumentException("Invalid cache or context token count.");
        var priorCacheRead = s.CacheReadTokens ?? (!s.Measured && c.Agent == "Claude" && previous == 0 ? 0L : (long?)null);
        var cacheDelta = c.CacheReadTokens - priorCacheRead;
        var tokenDelta = total - previous;
        if (cacheDelta < 0 || cacheDelta > tokenDelta)
            throw new Conflict("Cache-read token totals must be cumulative and within the reported token increase.");
        var cacheRead = c.CacheReadTokens ?? (tokenDelta == 0 ? priorCacheRead : null);
        var fresh = tokenDelta - cacheDelta;
        var priorAttention = s.Attention;
        var ended = c.Ended || c.Event == "SessionEnd";
        var attention = ended ? null : c.Event switch
        {
            "PermissionRequest" or "WaitingOnYou" => "Waiting on you",
            "Blocked" => "Blocked",
            "WaitingOnOthers" => "Waiting on others",
            "ReadyToMerge" => "Ready to merge",
            "Stop" when priorAttention == "Waiting on you" => null,
            "UserPromptSubmit" or "PreInvocation" or "PostToolUse" or "SessionEnd" or
            "SessionStart" or "Resumed" or "Resume" => null,
            _ => priorAttention,
        };
        long? attentionSince = attention == null ? null
            : attention == priorAttention && c.Event is not ("PermissionRequest" or "WaitingOnYou")
                && s.AttentionSince is long since ? since : now;
        s.Tokens = total;
        s.Started = Math.Min(s.Started, c.Started ?? now);
        s.Measured |= c.Tokens.HasValue;
        s.CacheReadTokens = cacheRead;
        var run = c.RunStarted ?? (c.Event == "SessionStart" ? now : (long?)null);
        if (run > (s.RunStarted ?? 0))
        {
            s.RunStarted = run;
            if (freshMetadata) s.ContextTokens = s.ContextWindow = null;
        }
        var reportedModel = Field(c.Model);
        if (freshMetadata)
        {
            s.MetadataAt = now;
            if (reportedModel != null && reportedModel != s.Model) s.ContextTokens = s.ContextWindow = null;
            s.Model = reportedModel ?? s.Model;
            s.ContextTokens = c.ContextTokens ?? s.ContextTokens;
            s.ContextWindow = c.ContextWindow ?? s.ContextWindow;
            s.Branch = Field(c.Branch) ?? s.Branch;
            s.ConversationId = Field(c.ConversationId) ?? s.ConversationId;
            s.ParentId = Field(c.ParentId) ?? s.ParentId;
        }
        if (now >= s.Updated && c.Event != "Metadata")
        {
            s.Updated = now;
            s.Ended = ended;
            s.Event = Field(c.Event);
            s.TurnId = Field(c.TurnId) ?? s.TurnId;
            s.Attention = attention;
            s.AttentionSince = attentionSince;
            if (c.Summary != null) s.Summary = Required(c.Summary, 240);
        }
        var delta = c.Baseline || (first && c.Event is "SessionStart" or "Resume") ? 0 : tokenDelta;
        if (first && c.History is { } history && (history.Count > 0 || c.Event == "SessionEnd"))
        {
            if (history.Count > 60 || history.Values.Any(v => v < 0 || v > total) || history.Values.Sum() > total)
                throw new ArgumentException("Invalid usage history.");
            foreach (var point in history.Where(p => p.Key >= now / 60 - PreviousUsageMinutes && p.Key <= now / 60))
                db.Add(new UsageRow
                {
                    Owner = owner,
                    Agent = s.Agent,
                    Source = s.Source,
                    Session = s.Session,
                    Minute = point.Key,
                    Tokens = point.Value
                });
        }
        else if (delta > 0)
        {
            var minute = await db.Usage.FindAsync([owner, now / 60, s.Agent, s.Source, s.Session], ct)
                ?? db.Add(new UsageRow
                {
                    Owner = owner,
                    Agent = s.Agent,
                    Source = s.Source,
                    Session = s.Session,
                    Minute = now / 60
                }).Entity;
            minute.Tokens += delta;
            minute.Fresh = AddKnown(minute.Fresh, fresh);
            minute.Cache = AddKnown(minute.Cache, cacheDelta);
            var sampleModel = reportedModel ?? (freshMetadata ? s.Model : null) ?? "";
            var sample = await db.UsageSamples.FindAsync([owner, now, s.Agent, s.Source, s.Session, sampleModel], ct)
                ?? db.Add(new UsageSampleRow
                {
                    Owner = owner,
                    Agent = s.Agent,
                    Source = s.Source,
                    Session = s.Session,
                    Model = sampleModel,
                    Second = now
                }).Entity;
            sample.Tokens += delta;
            sample.Fresh = AddKnown(sample.Fresh, fresh);
            sample.Cache = AddKnown(sample.Cache, cacheDelta);
        }
        return (s.Ticket ?? 0, $"{s.Agent} · {c.Event ?? s.Session}" + (delta > 0 ? $" · +{delta} tokens" : ""));
    }

    static long? AddKnown(long? current, long? delta) => current + delta ?? current ?? delta;

    static string Required(string? s, int max = 120) =>
        !string.IsNullOrWhiteSpace(s) && s.Length <= max && !s.Any(char.IsControl)
            ? s.Trim() : throw new ArgumentException($"Expected text of 1–{max} characters.");

    static Dictionary<string, string> ReadWorkflow(string? json) =>
        json != null ? JsonSerializer.Deserialize<Dictionary<string, string>>(json) ?? new() : new();

    static void CheckVersion(Change c, int version)
    {
        if (c.Version != version)
            throw new Conflict("This changed. Reopen the form and try again.");
    }
    static string ProjectPath(string? raw)
    {
        var path = Required(raw, 512);
        if (!Path.IsPathFullyQualified(path) || Path.GetFullPath(path) == "/")
            throw new ArgumentException("Enter an absolute project path below the root.");
        return Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
    }
    static string ValidateStatus(string? status, Dictionary<string, string> map) =>
        status != null && (Stages.Contains(status) || map.ContainsKey(status))
            ? status : throw new ArgumentException("Unknown status or a removed status is still in use.");
}
