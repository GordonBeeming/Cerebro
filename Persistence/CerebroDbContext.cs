using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

sealed class CerebroDbContext(DbContextOptions<CerebroDbContext> options) : DbContext(options)
{
    public DbSet<ReportingKeyRow> ReportingKeys => Set<ReportingKeyRow>();
    public DbSet<WorkspaceRow> Workspaces => Set<WorkspaceRow>();
    public DbSet<ProjectRow> Projects => Set<ProjectRow>();
    public DbSet<TicketRow> Tickets => Set<TicketRow>();
    public DbSet<SessionRow> Sessions => Set<SessionRow>();
    public DbSet<SessionLinkRow> SessionLinks => Set<SessionLinkRow>();
    public DbSet<UsageRow> Usage => Set<UsageRow>();
    public DbSet<UsageSampleRow> UsageSamples => Set<UsageSampleRow>();
    public DbSet<EventRow> Events => Set<EventRow>();
    public DbSet<QuotaRow> Quotas => Set<QuotaRow>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        // Subjects, paths, idempotency keys and session IDs are case-sensitive.
        foreach (var property in model.Model.GetEntityTypes().SelectMany(t => t.GetProperties()))
            if (property.ClrType == typeof(string)) property.SetCollation("Latin1_General_100_BIN2");
        model.Entity<WorkspaceRow>().HasKey(x => x.Owner);
        model.Entity<ReportingKeyRow>().HasOne<WorkspaceRow>().WithMany().HasForeignKey(x => x.Owner);
        model.Entity<ReportingKeyRow>().HasIndex(x => new { x.Owner, x.Name }).IsUnique();
        // An owner plus a full project path can exceed SQL Server's clustered key limit.
        model.Entity<ProjectRow>().HasKey(x => new { x.Owner, x.Path }).IsClustered(false);
        model.Entity<TicketRow>().HasKey(x => new { x.Owner, x.Id });
        model.Entity<TicketRow>().HasOne<ProjectRow>().WithMany().HasForeignKey(x => new { x.Owner, x.Path });
        model.Entity<SessionRow>().HasKey(x => new { x.Owner, x.Agent, x.Source, x.Session });
        model.Entity<SessionRow>().HasOne<TicketRow>().WithMany().HasForeignKey(x => new { x.Owner, x.Ticket });
        model.Entity<SessionLinkRow>().HasKey(x => new { x.Owner, x.Agent, x.Source, x.Session, x.Ticket });
        model.Entity<SessionLinkRow>().Property(x => x.Sequence).UseIdentityColumn();
        model.Entity<SessionLinkRow>().HasOne<TicketRow>().WithMany().HasForeignKey(x => new { x.Owner, x.Ticket });
        model.Entity<SessionLinkRow>().HasOne<SessionRow>().WithMany()
            .HasForeignKey(x => new { x.Owner, x.Agent, x.Source, x.Session });
        model.Entity<UsageRow>().HasKey(x => new { x.Owner, x.Minute, x.Agent, x.Source, x.Session });
        model.Entity<UsageSampleRow>().Property(x => x.Model).HasDefaultValue("").ValueGeneratedNever();
        model.Entity<UsageSampleRow>().HasKey(x => new { x.Owner, x.Second, x.Agent, x.Source, x.Session, x.Model }).IsClustered(false);
        model.Entity<EventRow>().HasKey(x => new { x.Owner, x.Key });
        model.Entity<EventRow>().Property(x => x.Sequence).UseIdentityColumn();
        model.Entity<EventRow>().HasIndex(x => new { x.Owner, x.Sequence });
        model.Entity<QuotaRow>().HasKey(x => new { x.Owner, x.Agent });
    }

    // Transaction ownership releases the lock on rollback, including client disconnects.
    public Task LockOwnerAsync(string owner, CancellationToken ct, bool readOnly = false)
    {
        if (string.IsNullOrWhiteSpace(owner) || owner.Length > 255 || owner.Trim() != owner || owner.Any(char.IsControl))
            throw new ArgumentException("Invalid owner.");
        var mode = readOnly ? "Shared" : "Exclusive";
        return Database.ExecuteSqlAsync($"""
            DECLARE @result int;
            EXEC @result = sys.sp_getapplock @Resource={owner}, @LockMode={mode},
                @LockOwner='Transaction', @LockTimeout=10000;
            IF @result < 0 THROW 50001, 'Workspace lock unavailable.', 1;
            """, ct);
    }
}

sealed class DesignContextFactory : IDesignTimeDbContextFactory<CerebroDbContext>
{
    public CerebroDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<CerebroDbContext>()
            .UseSqlServer(Environment.GetEnvironmentVariable("ConnectionStrings__Cerebro")).Options);
}
