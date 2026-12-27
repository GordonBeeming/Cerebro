using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Cerebro.Persistence.Migrations;

/// <inheritdoc />
public partial class _20261227173116_SessionTelemetry : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropPrimaryKey(
            name: "PK_UsageSamples",
            table: "UsageSamples");

        migrationBuilder.AddColumn<string>(
            name: "Model",
            table: "UsageSamples",
            type: "nvarchar(200)",
            maxLength: 200,
            nullable: false,
            defaultValue: "",
            collation: "Latin1_General_100_BIN2");

        migrationBuilder.AddColumn<long>(
            name: "MetadataAt",
            table: "Sessions",
            type: "bigint",
            nullable: true);

        migrationBuilder.AddColumn<long>(
            name: "RunStarted",
            table: "Sessions",
            type: "bigint",
            nullable: true);

        migrationBuilder.AddPrimaryKey(
            name: "PK_UsageSamples",
            table: "UsageSamples",
            columns: new[] { "Owner", "Second", "Agent", "Source", "Session", "Model" })
            .Annotation("SqlServer:Clustered", false);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // The old key stores one row per session-second. Fold mixed seconds
        // back into that shape before removing the model dimension.
        migrationBuilder.Sql("""
            SELECT [Owner], [Second], [Agent], [Source], [Session],
                SUM([Tokens]) AS [Tokens], SUM([Fresh]) AS [Fresh], SUM([Cache]) AS [Cache]
            INTO #MixedSamples FROM [UsageSamples]
            GROUP BY [Owner], [Second], [Agent], [Source], [Session]
            HAVING COUNT(*) > 1;
            DELETE u FROM [UsageSamples] u JOIN #MixedSamples m
              ON u.[Owner] = m.[Owner] AND u.[Second] = m.[Second] AND u.[Agent] = m.[Agent]
              AND u.[Source] = m.[Source] AND u.[Session] = m.[Session];
            INSERT INTO [UsageSamples] ([Owner], [Second], [Agent], [Source], [Session], [Tokens], [Fresh], [Cache], [Model])
            SELECT [Owner], [Second], [Agent], [Source], [Session], [Tokens], [Fresh], [Cache], N'' FROM #MixedSamples;
            DROP TABLE #MixedSamples;
            """);

        migrationBuilder.DropPrimaryKey(
            name: "PK_UsageSamples",
            table: "UsageSamples");

        migrationBuilder.DropColumn(
            name: "Model",
            table: "UsageSamples");

        migrationBuilder.DropColumn(
            name: "MetadataAt",
            table: "Sessions");

        migrationBuilder.DropColumn(
            name: "RunStarted",
            table: "Sessions");

        migrationBuilder.AddPrimaryKey(
            name: "PK_UsageSamples",
            table: "UsageSamples",
            columns: new[] { "Owner", "Second", "Agent", "Source", "Session" });
    }
}
