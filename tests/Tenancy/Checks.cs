using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json.Nodes;

// Run only through node scripts/sql-test.mjs dotnet run --project tests/Tenancy
static class Checks
{
    const string Client = "cerebro-tests", Issuer = "https://tenant.invalid/", Audience = "urn:cerebro:test";
    const string Owner = "google-oauth2|Abc", Other = "google-oauth2|abc";
    const string State = "/api/v1/state", Keys = "/api/v1/keys", Events = "/api/v1/events",
        Account = "/api/v1/account", Collector = "/api/v1/collector", Hub = "/live/negotiate?negotiateVersion=1";

    sealed class Host(RsaSecurityKey key) : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Production").UseContentRoot(Directory.GetCurrentDirectory());
            // Replace only remote issuer discovery. Exercise the app's actual JWT pipeline.
            builder.ConfigureServices(services => services.PostConfigure<JwtBearerOptions>(
                JwtBearerDefaults.AuthenticationScheme, options =>
                {
                    var metadata = new OpenIdConnectConfiguration { Issuer = Issuer };
                    metadata.SigningKeys.Add(key);
                    options.ConfigurationManager = new StaticConfigurationManager<OpenIdConnectConfiguration>(metadata);
                }));
        }
    }

    static async Task<JsonNode> Send(HttpClient http, string credential, string path, int status = 200,
        object? body = null, HttpMethod? method = null)
    {
        using var request = new HttpRequestMessage(method ?? (body == null ? HttpMethod.Get : HttpMethod.Post), path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", credential);
        if (body != null) request.Content = JsonContent.Create(body);
        using var response = await http.SendAsync(request);
        Check((int)response.StatusCode == status, $"{request.Method} {path} expected {status}, got {(int)response.StatusCode}");
        if (status != 200) return new JsonObject();
        return (await response.Content.ReadFromJsonAsync<JsonNode>())!;
    }

    static void Check(bool condition, string description)
    {
        if (!condition) throw new InvalidOperationException(description);
    }

    public static async Task Main()
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__cerebro");
        if (connection?.StartsWith("Server=127.0.0.1,") != true || !connection.Contains(";Database=CerebroTests;"))
            throw new InvalidOperationException("Run via scripts/sql-test.mjs with disposable SQL Server.");
        using var rsa = RSA.Create(2048);
        var key = new RsaSecurityKey(rsa) { KeyId = "test" };
        string Token(string sub, string azp = Client, string audience = Audience) =>
            new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
            {
                Issuer = Issuer,
                Audience = audience,
                Claims = new Dictionary<string, object> { ["sub"] = sub, ["azp"] = azp },
                SigningCredentials = new SigningCredentials(key, SecurityAlgorithms.RsaSha256)
            });
        var alice = Token(Owner);
        var bob = Token(Other);
        var legacy = RandomNumberGenerator.GetHexString(64);
        Environment.SetEnvironmentVariable("ASPNETCORE_TEST_CONTENTROOT_CEREBRO", Directory.GetCurrentDirectory());
        Environment.SetEnvironmentVariable("Auth0__Domain", new Uri(Issuer).Host);
        Environment.SetEnvironmentVariable("Auth0__Audience", Audience);
        Environment.SetEnvironmentVariable("Auth0__ClientId", Client);
        Environment.SetEnvironmentVariable("Auth0__OwnerSubject", Owner);
        Environment.SetEnvironmentVariable("Cerebro__IngestionKey", legacy);
        Environment.SetEnvironmentVariable("Azure__SignalR__ConnectionString", "");
        Environment.SetEnvironmentVariable("Logging__LogLevel__Default", "Warning");

        await using (var host = new Host(key))
        {
            using var http = host.CreateClient();
            foreach (var bad in new[] { "invalid", Token(Owner, "other"), Token(Owner, Client, "wrong"), Token("robot@clients") })
                await Send(http, bad, State, 401);
            await Send(http, alice, Hub, method: HttpMethod.Post);
            await Send(http, bob, Hub, method: HttpMethod.Post);
            await Send(http, legacy, Hub, 401, method: HttpMethod.Post);
            await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Send(http, bob, State)));
            Check((await Send(http, alice, Account))["owner"]!.ToString() == Owner, "Owner sign-in");
            Check((await Send(http, bob, Account))["owner"]!.ToString() == Other, "Second sign-in");
            var original = (await Send(http, alice, Keys)).AsArray().Single()!;
            Check((await Send(http, bob, Keys)).AsArray().Count == 0, "Legacy credential leaked");

            object Ticket(string title) => new { kind = "create", key = "same-key", title, path = "/repo" };
            await Send(http, legacy, Events, body: Ticket("First"));
            await Send(http, bob, Events, 400, new { kind = "move", key = "move", ticket = 1, status = "Done", version = 1 });
            await Send(http, bob, Events, body: Ticket("Second"));
            await Send(http, bob, Events, body: new { kind = "move", key = "move", ticket = 1, status = "Done", version = 1 });
            await Send(http, alice, Events, body: new { kind = "display", key = "display", showCacheReads = true });
            var first = await Send(http, alice, State);
            var second = await Send(http, bob, State);
            Check(first["tickets"]!.AsArray().Single()!["title"]!.ToString() == "First" &&
                first["tickets"]![0]!["status"]!.ToString() == "New", "Ticket overwritten by second account");
            Check(second["tickets"]!.AsArray().Single()!["title"]!.ToString() == "Second" &&
                second["tickets"]![0]!["status"]!.ToString() == "Done", "Second account did not receive its own ticket");
            Check((bool)first["showCacheReads"]! && !(bool)second["showCacheReads"]!, "Preference isolation");

            var cloud = await Send(http, bob, Keys, body: new { name = "Runner", source = "Cloud" });
            var credential = cloud["token"]!.ToString();
            var id = cloud["key"]!["id"]!.ToString();
            var list = await Send(http, bob, Keys);
            Check(list.AsArray().Single()!["token"] == null && !list.ToJsonString().Contains(credential), "Credential exposed in listing");
            await Send(http, alice, $"{Keys}/{id}", 404, method: HttpMethod.Delete);
            await Send(http, alice, $"{Keys}/{id}/rotate", 404, method: HttpMethod.Post);
            await Send(http, credential, State, 401);
            await Send(http, credential, Keys, 401);
            await Send(http, credential, Hub, 401, method: HttpMethod.Post);
            await Send(http, bob, Collector, 403);
            var cloudIdentity = await Send(http, credential, Collector);
            var localIdentity = await Send(http, legacy, Collector);
            Check(cloudIdentity["scope"]!.ToString() != localIdentity["scope"]!.ToString(), "Collector scopes collide");
            await Send(http, credential, Events, 403, new { kind = "display", key = "display" });
            await Send(http, credential, Events, 403, new { kind = "quota", key = "quota" });
            object Report(string? source) => new { kind = "session", key = "session", agent = "Codex", session = "one", path = "/repo", tokens = 42, source };
            await Send(http, credential, Events, 403, Report("Local"));
            await Send(http, legacy, Events, 403, Report("Cloud"));
            await Send(http, credential, Events, body: Report(null));
            var row = (await Send(http, bob, State))["sessions"]!.AsArray().Single()!;
            Check(row["source"]!.ToString() == "Cloud", "Reporting source not enforced");
            Check((await Send(http, alice, State))["sessions"]!.AsArray().Count == 0, "Session leaked");
            var rotated = await Send(http, bob, $"{Keys}/{id}/rotate", method: HttpMethod.Post);
            var replacement = rotated["token"]!.ToString();
            await Send(http, credential, Collector, 401);
            await Send(http, replacement, Collector);
            await Send(http, bob, $"{Keys}/{rotated["key"]!["id"]}", 204, method: HttpMethod.Delete);
            await Send(http, replacement, Collector, 401);
            await Send(http, alice, $"{Keys}/{original["id"]}", 204, method: HttpMethod.Delete);
            await Send(http, legacy, Collector, 401);
        }
        await using var restart = new Host(key);
        using var after = restart.CreateClient();
        await Send(after, legacy, Collector, 401);
        Check((await Send(after, alice, Keys)).AsArray().Count == 0, "Revoked legacy key reimported");
        Check((await Send(after, bob, State))["sessions"]!.AsArray().Count == 1, "Workspace not persisted");
        Console.WriteLine("Tenant, credential, source and SignalR checks passed.");
    }
}
