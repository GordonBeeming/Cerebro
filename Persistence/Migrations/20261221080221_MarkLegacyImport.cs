using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Cerebro.Persistence.Migrations;

/// <inheritdoc />
public partial class _20261221080221_MarkLegacyImport : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<bool>(
            name: "LegacyImported",
            table: "Workspaces",
            type: "bit",
            nullable: false,
            defaultValue: false);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "LegacyImported",
            table: "Workspaces");
    }
}
