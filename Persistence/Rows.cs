using System.ComponentModel.DataAnnotations;

sealed class WorkspaceRow
{
    [MaxLength(255)] public required string Owner { get; set; }
    public bool LegacyImported { get; set; }
    public bool ShowCacheReads { get; set; }
    public int LastTicket { get; set; }
}

sealed class ProjectRow
{
    [MaxLength(255)] public required string Owner { get; set; }
    [MaxLength(512)] public required string Path { get; set; }
    public string? Workflow { get; set; }
    public int Version { get; set; } = 1;
}

sealed class TicketRow
{
    [MaxLength(255)] public required string Owner { get; set; }
    public int Id { get; set; }
    [MaxLength(180)] public required string Title { get; set; }
    [MaxLength(512)] public required string Path { get; set; }
    [MaxLength(32)] public required string Status { get; set; }
    public int Version { get; set; } = 1;
}

sealed class SessionRow
{
    [MaxLength(255)] public required string Owner { get; set; }
    [MaxLength(16)] public required string Agent { get; set; }
    [MaxLength(8)] public required string Source { get; set; }
    [MaxLength(120)] public required string Session { get; set; }
    public int? Ticket { get; set; }
    public long Tokens { get; set; }
    public long Updated { get; set; }
    public bool Ended { get; set; }
    public long Started { get; set; }
    public long? MetadataAt { get; set; }
    public long? RunStarted { get; set; }
    [MaxLength(512)] public required string Path { get; set; }
    public string? ConversationId { get; set; }
    public string? Model { get; set; }
    public string? Branch { get; set; }
    public string? TurnId { get; set; }
    public string? Event { get; set; }
    public string? ParentId { get; set; }
    public bool Measured { get; set; }
    public string? Attention { get; set; }
    public long? AttentionSince { get; set; }
    public bool TicketAssigned { get; set; }
    public long? CacheReadTokens { get; set; }
    public long? ContextTokens { get; set; }
    public long? ContextWindow { get; set; }
    public string? Summary { get; set; }
}

sealed class SessionLinkRow
{
    [MaxLength(255)] public required string Owner { get; set; }
    [MaxLength(16)] public required string Agent { get; set; }
    [MaxLength(8)] public required string Source { get; set; }
    [MaxLength(120)] public required string Session { get; set; }
    public int Ticket { get; set; }
    public long Sequence { get; set; }
}

sealed class UsageRow
{
    [MaxLength(255)] public required string Owner { get; set; }
    [MaxLength(16)] public required string Agent { get; set; }
    [MaxLength(8)] public required string Source { get; set; }
    [MaxLength(120)] public required string Session { get; set; }
    public long Minute { get; set; }
    public long Tokens { get; set; }
    public long? Fresh { get; set; }
    public long? Cache { get; set; }
}

sealed class UsageSampleRow
{
    [MaxLength(255)] public required string Owner { get; set; }
    [MaxLength(16)] public required string Agent { get; set; }
    [MaxLength(8)] public required string Source { get; set; }
    [MaxLength(120)] public required string Session { get; set; }
    public long Second { get; set; }
    [MaxLength(200)] public string Model { get; set; } = "";
    public long Tokens { get; set; }
    public long? Fresh { get; set; }
    public long? Cache { get; set; }
}

sealed class EventRow
{
    [MaxLength(255)] public required string Owner { get; set; }
    [MaxLength(120)] public required string Key { get; set; }
    public int Ticket { get; set; }
    [MaxLength(32)] public required string Kind { get; set; }
    public required string Detail { get; set; }
    public long Time { get; set; }
    public long Sequence { get; set; }
}

sealed class QuotaRow
{
    [MaxLength(255)] public required string Owner { get; set; }
    [MaxLength(16)] public required string Agent { get; set; }
    public required string Data { get; set; }
    public long Sampled { get; set; }
}

sealed class ReportingKeyRow
{
    public Guid Id { get; set; }
    [MaxLength(255)] public required string Owner { get; set; }
    [MaxLength(64)] public required string Name { get; set; }
    [MaxLength(5)] public required string Source { get; set; }
    [MaxLength(32)] public required byte[] TokenHash { get; set; }
    public long CreatedAt { get; set; }
    public long? LastUsedAt { get; set; }
}
