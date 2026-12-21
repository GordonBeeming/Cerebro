using Microsoft.Extensions.Configuration;

var builder = DistributedApplication.CreateBuilder(new DistributedApplicationOptions { Args = args, DisableDashboard = true });
var port = builder.Configuration.GetValue("CerebroPort", 5187);
var password = builder.AddParameter("sqlpassword", secret: true);
var sql = builder.AddSqlServer("sql", password, port: 15437)
    .WithImageTag("2025-latest")
    .WithDataVolume("cerebro-dev-sql")
    .WithLifetime(ContainerLifetime.Persistent)
    .AddDatabase("cerebro");
var api = builder.AddProject<Projects.Cerebro>("api")
    .WithReference(sql).WaitFor(sql)
    .WithEnvironment("ASPNETCORE_ENVIRONMENT", "Development")
    .WithEnvironment("Cerebro__LocalOnly", "true")
    .WithEnvironment("CerebroPort", port.ToString())
    .WithHttpEndpoint(port: port, name: "http", isProxied: false);
if (builder.Configuration["CerebroImportSnapshot"] is { Length: > 0 } source)
{
    if (!Path.IsPathFullyQualified(source) || !File.Exists(source))
        throw new ArgumentException("An existing absolute snapshot path is required.");
    var import = builder.AddProject<Projects.Import>("import")
        .WithReference(sql).WaitFor(sql)
        .WithArgs(source, "local");
    api.WaitForCompletion(import);
}
builder.Build().Run();
