using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Cerebro.Persistence.Migrations;

/// <inheritdoc />
public partial class _20261227165244_SessionRunAndSampleModel : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "Model",
            table: "UsageSamples",
            type: "nvarchar(200)",
            maxLength: 200,
            nullable: true,
            collation: "Latin1_General_100_BIN2");

        migrationBuilder.AddColumn<long>(
            name: "RunStarted",
            table: "Sessions",
            type: "bigint",
            nullable: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "Model",
            table: "UsageSamples");

        migrationBuilder.DropColumn(
            name: "RunStarted",
            table: "Sessions");
    }
}
