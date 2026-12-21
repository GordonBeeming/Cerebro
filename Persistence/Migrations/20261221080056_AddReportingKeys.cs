using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Cerebro.Persistence.Migrations;

/// <inheritdoc />
public partial class _20261221080056_AddReportingKeys : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "ReportingKeys",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                Owner = table.Column<string>(type: "nvarchar(255)", maxLength: 255, nullable: false, collation: "Latin1_General_100_BIN2"),
                Name = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false, collation: "Latin1_General_100_BIN2"),
                Source = table.Column<string>(type: "nvarchar(5)", maxLength: 5, nullable: false, collation: "Latin1_General_100_BIN2"),
                TokenHash = table.Column<byte[]>(type: "varbinary(32)", maxLength: 32, nullable: false),
                CreatedAt = table.Column<long>(type: "bigint", nullable: false),
                LastUsedAt = table.Column<long>(type: "bigint", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ReportingKeys", x => x.Id);
                table.ForeignKey(
                    name: "FK_ReportingKeys_Workspaces_Owner",
                    column: x => x.Owner,
                    principalTable: "Workspaces",
                    principalColumn: "Owner",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_ReportingKeys_Owner_Name",
            table: "ReportingKeys",
            columns: new[] { "Owner", "Name" },
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "ReportingKeys");
    }
}
