using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using System.Security.Claims;


var builder = WebApplication.CreateBuilder(args);
var config = builder.Configuration;
string Required(string key) => !string.IsNullOrWhiteSpace(config[key]) ? config[key]! :
    throw new InvalidOperationException($"Missing required setting {key}.");
var local = builder.Environment.IsDevelopment() && config.GetValue<bool>("Cerebro:LocalOnly");
var provisioning = !local && config.GetValue<bool>("Cerebro:ProvisioningOnly");
var connection = Required("ConnectionStrings:cerebro");
var domain = local || provisioning ? null : Required("Auth0:Domain");
var audience = local || provisioning ? null : Required("Auth0:Audience");
var clientId = local || provisioning ? null : Required("Auth0:ClientId");
// A pre-tenancy installation can import its existing credential exactly once.
var legacyOwner = config["Auth0:OwnerSubject"];
var legacyKey = config["Cerebro:IngestionKey"];
if (!local && !provisioning && (Uri.CheckHostName(domain) != UriHostNameType.Dns ||
    ((legacyOwner != null || legacyKey != null) && (string.IsNullOrWhiteSpace(legacyOwner) || legacyKey is not { Length: >= 32 }))))
    throw new InvalidOperationException("Invalid issuer or incomplete legacy collector settings.");
builder.Logging.AddFilter("Microsoft.AspNetCore.Hosting.Diagnostics", LogLevel.Warning);
builder.WebHost.ConfigureKestrel(k =>
{
    if (local) k.ListenLocalhost(config.GetValue("CerebroPort", 5187));
    k.Limits.MaxRequestBodySize = 16384;
});
builder.Services.AddDbContext<CerebroDbContext>(options =>
    options.UseSqlServer(connection, sql => sql.EnableRetryOnFailure()));
builder.Services.AddScoped<Store>();
builder.Services.AddScoped<ReportingKeys>();
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(options =>
{
    if (local || provisioning) return;
    options.Authority = $"https://{domain}/";
    options.Audience = audience;
    options.MapInboundClaims = false;
    options.TokenValidationParameters.ValidAlgorithms = ["RS256"];
    options.Events = new JwtBearerEvents
    {
        OnTokenValidated = context =>
        {
            var user = context.Principal!;
            var sub = user.FindFirstValue("sub");
            if (string.IsNullOrWhiteSpace(sub) || sub.Length > 255 || sub.Trim() != sub || sub.Any(char.IsControl)
                || user.FindAll("sub").Count() != 1 || sub.EndsWith("@clients", StringComparison.Ordinal)
                || user.FindFirstValue("gty") == "client-credentials"
                || user.FindFirstValue("azp") != clientId)
                context.Fail("Expected a user access token for the Cerebro application.");
            return Task.CompletedTask;
        },
        OnMessageReceived = context =>
        {
            if (context.Request.Path.StartsWithSegments("/live") &&
                (context.HttpContext.WebSockets.IsWebSocketRequest ||
                 context.Request.Headers.Accept.ToString().Contains("text/event-stream", StringComparison.OrdinalIgnoreCase)))
                context.Token = context.Request.Query["access_token"];
            return Task.CompletedTask;
        }
    };
});
builder.Services.AddAuthorization(options =>
{
    options.AddPolicy("owner", policy => policy.RequireAuthenticatedUser().RequireClaim("sub")
        .RequireAssertion(c => c.User.Identity?.AuthenticationType != "Collector"));
    options.AddPolicy("write", policy => policy.RequireAuthenticatedUser().RequireClaim("sub"));
});
builder.Services.AddSingleton<IUserIdProvider, SubjectUser>();
var realtime = builder.Services.AddSignalR();
if (!string.IsNullOrWhiteSpace(config["Azure:SignalR:ConnectionString"]))
    realtime.AddAzureSignalR(o => o.ApplicationName = "Cerebro");

var app = builder.Build();
await using (var scope = app.Services.CreateAsyncScope())
{
    var services = scope.ServiceProvider;
    await services.GetRequiredService<CerebroDbContext>().Database.MigrateAsync();
    if (!local && !provisioning && legacyOwner != null && legacyKey != null &&
        !await services.GetRequiredService<CerebroDbContext>().Workspaces.AnyAsync(w => w.LegacyImported))
    {
        await services.GetRequiredService<Store>().EnsureWorkspaceAsync(legacyOwner, CancellationToken.None);
        await services.GetRequiredService<ReportingKeys>().ImportLegacyAsync(legacyOwner, legacyKey, CancellationToken.None);
    }
}

app.Use(async (ctx, next) =>
{
    ctx.Response.Headers.CacheControl = "no-store";
    ctx.Response.Headers["X-Frame-Options"] = "DENY";
    var req = ctx.Request;
    if (provisioning && req.Path.Value is not ("/health/live" or "/health/ready"))
    {
        ctx.Response.StatusCode = 503;
        await ctx.Response.WriteAsync("Cerebro is waiting for sign-in configuration.");
        return;
    }
    if (local && (req.Host.Host is not ("localhost" or "127.0.0.1") ||
        (req.Headers.Origin.Count > 0 && req.Headers.Origin != $"http://{req.Host}")))
    {
        ctx.Response.StatusCode = 403;
        return;
    }
    try { await next(); }
    catch (ArgumentException ex) when (!ctx.Response.HasStarted) { await Error(400, ex.Message); }
    catch (Conflict ex) when (!ctx.Response.HasStarted) { await Error(409, ex.Message); }
    catch (OperationCanceledException) when (ctx.RequestAborted.IsCancellationRequested) { ctx.Abort(); }
    catch (Exception ex) when (!ctx.Response.HasStarted)
    {
        app.Logger.LogError("Request {Trace} failed ({Type})", ctx.TraceIdentifier, ex.GetType().Name);
        await Error(500, "Storage unavailable. Retry shortly.");
    }
    async Task Error(int status, string error)
    {
        ctx.Response.StatusCode = status;
        await ctx.Response.WriteAsJsonAsync(new { error });
    }
});
app.UseDefaultFiles();
app.UseStaticFiles();
// Collector identities are accepted only on the two reporting endpoints.
app.Use(async (ctx, next) =>
{
    var req = ctx.Request;
    if (local)
    {
        ctx.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("sub", "local")], "Local"));
        req.Headers.Remove("Authorization");
    }
    else if ((req.Method == "POST" && req.Path == "/api/v1/events") ||
             (req.Method == "GET" && req.Path == "/api/v1/collector"))
    {
        var header = req.Headers.Authorization.ToString();
        if (header.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)
            && (header.StartsWith("Bearer cbr_", StringComparison.OrdinalIgnoreCase) || (header.Length <= 519 && header.Count(ch => ch == '.') != 2)))
        {
            var keys = ctx.RequestServices.GetRequiredService<ReportingKeys>();
            var key = await keys.AuthenticateAsync(header[7..], ctx.RequestAborted);
            if (key == null) { ctx.Response.StatusCode = 401; return; }
            ctx.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("sub", key.Owner)], "Collector"));
            ctx.Items["reporter"] = key;
            req.Headers.Remove("Authorization");
        }
    }
    await next();
});
app.UseAuthentication();
app.UseAuthorization();
app.MapGet("/health/live", () => Results.Ok());
app.MapGet("/health/ready", async (CerebroDbContext db, CancellationToken ct) =>
    await db.Database.CanConnectAsync(ct) ? Results.Ok() : Results.StatusCode(503));
app.MapGet("/api/config", () => new { local, domain, audience, clientId });
app.MapHub<Dashboard>("/live").RequireAuthorization("owner");
static string Owner(HttpContext ctx) => ctx.User.FindFirstValue("sub")!;
app.MapGet("/api/v1/state", async (Store store, HttpContext ctx, CancellationToken ct) =>
{
    var owner = Owner(ctx);
    await store.EnsureWorkspaceAsync(owner, ct);
    return Results.Json(await store.StateAsync(owner, ct));
}).RequireAuthorization("owner");

app.MapGet("/api/v1/account", async (Store store, HttpContext ctx, CancellationToken ct) =>
{
    var owner = Owner(ctx);
    await store.EnsureWorkspaceAsync(owner, ct);
    return Results.Ok(new { local, owner });
}).RequireAuthorization("owner");

if (!local)
{
    app.MapGet("/api/v1/collector", (HttpContext ctx) =>
    {
        if (ctx.Items["reporter"] is not ReportingIdentity key) return Results.Forbid();
        var scope = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
            System.Text.Encoding.UTF8.GetBytes(key.Owner)));
        return Results.Ok(new { scope, key.Source, key.Id });
    }).RequireAuthorization("write");

    var credentials = app.MapGroup("/api/v1/keys").RequireAuthorization("owner");
    credentials.MapGet("", async (ReportingKeys keys, HttpContext ctx, CancellationToken ct) =>
        Results.Ok(await keys.ListAsync(Owner(ctx), ct)));
    credentials.MapPost("", async (KeyRequest request, Store store, ReportingKeys keys, HttpContext ctx, CancellationToken ct) =>
    {
        var owner = Owner(ctx);
        await store.EnsureWorkspaceAsync(owner, ct);
        var issued = await keys.CreateAsync(owner, request.Name, request.Source, ct);
        app.Logger.LogInformation("Created reporting key {Id} for {Owner}", issued.Key.Id, owner);
        return Results.Ok(issued);
    });
    credentials.MapPost("/{id:guid}/rotate", async (Guid id, ReportingKeys keys, HttpContext ctx, CancellationToken ct) =>
    {
        var issued = await keys.RotateAsync(Owner(ctx), id, ct);
        if (issued == null) return Results.NotFound();
        app.Logger.LogInformation("Rotated reporting key {OldId} to {Id} for {Owner}", id, issued.Key.Id, Owner(ctx));
        return Results.Ok(issued);
    });
    credentials.MapDelete("/{id:guid}", async (Guid id, ReportingKeys keys, HttpContext ctx, CancellationToken ct) =>
    {
        if (!await keys.RevokeAsync(Owner(ctx), id, ct)) return Results.NotFound();
        app.Logger.LogInformation("Revoked reporting key {Id} for {Owner}", id, Owner(ctx));
        return Results.NoContent();
    });
}
app.MapPost("/api/v1/events", async (Change change, Store store, IHubContext<Dashboard> hub, HttpContext ctx, CancellationToken ct) =>
{
    var owner = Owner(ctx);
    if (ctx.Items["reporter"] is ReportingIdentity reporter)
    {
        if (change.Kind is not ("create" or "session" or "move" or "link" or "quota")
            || (change.Source != null && change.Source != reporter.Source)
            || (change.Kind == "quota" && reporter.Source != "Local"))
            return Results.StatusCode(403);
        change = change with { Source = reporter.Source };
    }
    var id = await store.ApplyAsync(owner, change, ct);
    try
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
        await hub.Clients.User(owner).SendAsync("changed", timeout.Token);
    }
    catch (Exception ex) { app.Logger.LogWarning("Refresh failed ({Type})", ex.GetType().Name); }
    return Results.Ok(new { id });
}).RequireAuthorization("write");
app.MapFallbackToFile("/studio", "index.html");
app.Run();

sealed class Dashboard : Hub;
sealed class Conflict(string reason) : InvalidOperationException(reason);
sealed class SubjectUser : IUserIdProvider
{
    public string? GetUserId(HubConnectionContext connection) => connection.User?.FindFirst("sub")?.Value;
}

sealed record KeyRequest(string Name, string Source);
public partial class Program { }
