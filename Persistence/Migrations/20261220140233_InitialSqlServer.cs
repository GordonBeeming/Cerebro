using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Cerebro.Persistence.Migrations;

/// <inheritdoc />
public partial class _20261220140233_InitialSqlServer : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "Events",
            columns: table => new
            {
                Owner = table.Column<string>(type: "nvarchar(255)", maxLength: 255, nullable: false, collation: "Latin1_General_100_BIN2"),
                Key = table.Column<string>(type: "nvarchar(120)", maxLength: 120, nullable: false, collation: "Latin1_General_100_BIN2"),
                Ticket = table.Column<int>(type: "int", nullable: false),
                Kind = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false, collation: "Latin1_General_100_BIN2"),
                Detail = table.Column<string>(type: "nvarchar(max)", nullable: false, collation: "Latin1_General_100_BIN2"),
                Time = table.Column<long>(type: "bigint", nullable: false),
                Sequence = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("SqlServer:Identity", "1, 1")
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Events", x => new { x.Owner, x.Key });
            });

        migrationBuilder.CreateTable(
            name: "Projects",
            columns: table => new
            {
                Owner = table.Column<string>(type: "nvarchar(255)", maxLength: 255, nullable: false, collation: "Latin1_General_100_BIN2"),
                Path = table.Column<string>(type: "nvarchar(512)", maxLength: 512, nullable: false, collation: "Latin1_General_100_BIN2"),
                Workflow = table.Column<string>(type: "nvarchar(max)", nullable: true, collation: "Latin1_General_100_BIN2"),
                Version = table.Column<int>(type: "int", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Projects", x => new { x.Owner, x.Path })
                    .Annotation("SqlServer:Clustered", false);
            });

        migrationBuilder.CreateTable(
            name: "Quotas",
            columns: table => new
            {
                Owner = table.Column<string>(type: "nvarchar(255)", maxLength: 255, nullable: false, collation: "Latin1_General_100_BIN2"),
                Agent = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, collation: "Latin1_General_100_BIN2"),
                Data = table.Column<string>(type: "nvarchar(max)", nullable: false, collation: "Latin1_General_100_BIN2"),
                Sampled = table.Column<long>(type: "bigint", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Quotas", x => new { x.Owner, x.Agent });
            });

        migrationBuilder.CreateTable(
            name: "Usage",
            columns: table => new
            {
                Owner = table.Column<string>(type: "nvarchar(255)", maxLength: 255, nullable: false, collation: "Latin1_General_100_BIN2"),
                Agent = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, collation: "Latin1_General_100_BIN2"),
                Source = table.Column<string>(type: "nvarchar(8)", maxLength: 8, nullable: false, collation: "Latin1_General_100_BIN2"),
                Session = table.Column<string>(type: "nvarchar(120)", maxLength: 120, nullable: false, collation: "Latin1_General_100_BIN2"),
                Minute = table.Column<long>(type: "bigint", nullable: false),
                Tokens = table.Column<long>(type: "bigint", nullable: false),
                Fresh = table.Column<long>(type: "bigint", nullable: true),
                Cache = table.Column<long>(type: "bigint", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Usage", x => new { x.Owner, x.Minute, x.Agent, x.Source, x.Session });
            });

        migrationBuilder.CreateTable(
            name: "UsageSamples",
            columns: table => new
            {
                Owner = table.Column<string>(type: "nvarchar(255)", maxLength: 255, nullable: false, collation: "Latin1_General_100_BIN2"),
                Agent = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, collation: "Latin1_General_100_BIN2"),
                Source = table.Column<string>(type: "nvarchar(8)", maxLength: 8, nullable: false, collation: "Latin1_General_100_BIN2"),
                Session = table.Column<string>(type: "nvarchar(120)", maxLength: 120, nullable: false, collation: "Latin1_General_100_BIN2"),
                Second = table.Column<long>(type: "bigint", nullable: false),
                Tokens = table.Column<long>(type: "bigint", nullable: false),
                Fresh = table.Column<long>(type: "bigint", nullable: true),
                Cache = table.Column<long>(type: "bigint", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_UsageSamples", x => new { x.Owner, x.Second, x.Agent, x.Source, x.Session });
            });

        migrationBuilder.CreateTable(
            name: "Workspaces",
            columns: table => new
            {
                Owner = table.Column<string>(type: "nvarchar(255)", maxLength: 255, nullable: false, collation: "Latin1_General_100_BIN2"),
                ShowCacheReads = table.Column<bool>(type: "bit", nullable: false),
                LastTicket = table.Column<int>(type: "int", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Workspaces", x => x.Owner);
            });

        migrationBuilder.CreateTable(
            name: "Tickets",
            columns: table => new
            {
                Owner = table.Column<string>(type: "nvarchar(255)", maxLength: 255, nullable: false, collation: "Latin1_General_100_BIN2"),
                Id = table.Column<int>(type: "int", nullable: false),
                Title = table.Column<string>(type: "nvarchar(180)", maxLength: 180, nullable: false, collation: "Latin1_General_100_BIN2"),
                Path = table.Column<string>(type: "nvarchar(512)", maxLength: 512, nullable: false, collation: "Latin1_General_100_BIN2"),
                Status = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false, collation: "Latin1_General_100_BIN2"),
                Version = table.Column<int>(type: "int", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Tickets", x => new { x.Owner, x.Id });
                table.ForeignKey(
                    name: "FK_Tickets_Projects_Owner_Path",
                    columns: x => new { x.Owner, x.Path },
                    principalTable: "Projects",
                    principalColumns: new[] { "Owner", "Path" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Sessions",
            columns: table => new
            {
                Owner = table.Column<string>(type: "nvarchar(255)", maxLength: 255, nullable: false, collation: "Latin1_General_100_BIN2"),
                Agent = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, collation: "Latin1_General_100_BIN2"),
                Source = table.Column<string>(type: "nvarchar(8)", maxLength: 8, nullable: false, collation: "Latin1_General_100_BIN2"),
                Session = table.Column<string>(type: "nvarchar(120)", maxLength: 120, nullable: false, collation: "Latin1_General_100_BIN2"),
                Ticket = table.Column<int>(type: "int", nullable: true),
                Tokens = table.Column<long>(type: "bigint", nullable: false),
                Updated = table.Column<long>(type: "bigint", nullable: false),
                Ended = table.Column<bool>(type: "bit", nullable: false),
                Started = table.Column<long>(type: "bigint", nullable: false),
                Path = table.Column<string>(type: "nvarchar(512)", maxLength: 512, nullable: false, collation: "Latin1_General_100_BIN2"),
                ConversationId = table.Column<string>(type: "nvarchar(max)", nullable: true, collation: "Latin1_General_100_BIN2"),
                Model = table.Column<string>(type: "nvarchar(max)", nullable: true, collation: "Latin1_General_100_BIN2"),
                Branch = table.Column<string>(type: "nvarchar(max)", nullable: true, collation: "Latin1_General_100_BIN2"),
                TurnId = table.Column<string>(type: "nvarchar(max)", nullable: true, collation: "Latin1_General_100_BIN2"),
                Event = table.Column<string>(type: "nvarchar(max)", nullable: true, collation: "Latin1_General_100_BIN2"),
                ParentId = table.Column<string>(type: "nvarchar(max)", nullable: true, collation: "Latin1_General_100_BIN2"),
                Measured = table.Column<bool>(type: "bit", nullable: false),
                Attention = table.Column<string>(type: "nvarchar(max)", nullable: true, collation: "Latin1_General_100_BIN2"),
                AttentionSince = table.Column<long>(type: "bigint", nullable: true),
                TicketAssigned = table.Column<bool>(type: "bit", nullable: false),
                CacheReadTokens = table.Column<long>(type: "bigint", nullable: true),
                ContextTokens = table.Column<long>(type: "bigint", nullable: true),
                ContextWindow = table.Column<long>(type: "bigint", nullable: true),
                Summary = table.Column<string>(type: "nvarchar(max)", nullable: true, collation: "Latin1_General_100_BIN2")
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Sessions", x => new { x.Owner, x.Agent, x.Source, x.Session });
                table.ForeignKey(
                    name: "FK_Sessions_Tickets_Owner_Ticket",
                    columns: x => new { x.Owner, x.Ticket },
                    principalTable: "Tickets",
                    principalColumns: new[] { "Owner", "Id" });
            });

        migrationBuilder.CreateTable(
            name: "SessionLinks",
            columns: table => new
            {
                Owner = table.Column<string>(type: "nvarchar(255)", maxLength: 255, nullable: false, collation: "Latin1_General_100_BIN2"),
                Agent = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, collation: "Latin1_General_100_BIN2"),
                Source = table.Column<string>(type: "nvarchar(8)", maxLength: 8, nullable: false, collation: "Latin1_General_100_BIN2"),
                Session = table.Column<string>(type: "nvarchar(120)", maxLength: 120, nullable: false, collation: "Latin1_General_100_BIN2"),
                Ticket = table.Column<int>(type: "int", nullable: false),
                Sequence = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("SqlServer:Identity", "1, 1")
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_SessionLinks", x => new { x.Owner, x.Agent, x.Source, x.Session, x.Ticket });
                table.ForeignKey(
                    name: "FK_SessionLinks_Sessions_Owner_Agent_Source_Session",
                    columns: x => new { x.Owner, x.Agent, x.Source, x.Session },
                    principalTable: "Sessions",
                    principalColumns: new[] { "Owner", "Agent", "Source", "Session" },
                    onDelete: ReferentialAction.Cascade);
                table.ForeignKey(
                    name: "FK_SessionLinks_Tickets_Owner_Ticket",
                    columns: x => new { x.Owner, x.Ticket },
                    principalTable: "Tickets",
                    principalColumns: new[] { "Owner", "Id" },
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_Events_Owner_Sequence",
            table: "Events",
            columns: new[] { "Owner", "Sequence" });

        migrationBuilder.CreateIndex(
            name: "IX_SessionLinks_Owner_Ticket",
            table: "SessionLinks",
            columns: new[] { "Owner", "Ticket" });

        migrationBuilder.CreateIndex(
            name: "IX_Sessions_Owner_Ticket",
            table: "Sessions",
            columns: new[] { "Owner", "Ticket" });

        migrationBuilder.CreateIndex(
            name: "IX_Tickets_Owner_Path",
            table: "Tickets",
            columns: new[] { "Owner", "Path" });
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "Events");

        migrationBuilder.DropTable(
            name: "Quotas");

        migrationBuilder.DropTable(
            name: "SessionLinks");

        migrationBuilder.DropTable(
            name: "Usage");

        migrationBuilder.DropTable(
            name: "UsageSamples");

        migrationBuilder.DropTable(
            name: "Workspaces");

        migrationBuilder.DropTable(
            name: "Sessions");

        migrationBuilder.DropTable(
            name: "Tickets");

        migrationBuilder.DropTable(
            name: "Projects");
    }
}
