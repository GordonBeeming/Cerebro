FROM node:24-bookworm-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY web/ web/
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:11.0 AS build
WORKDIR /src
COPY Cerebro.csproj ./
RUN dotnet restore Cerebro.csproj
COPY Program.cs Store.cs ReportingKeys.cs ./
COPY Persistence/ Persistence/
COPY --from=web /src/wwwroot/ wwwroot/
RUN dotnet publish Cerebro.csproj --no-restore -c Release -o /out

FROM mcr.microsoft.com/dotnet/aspnet:11.0
WORKDIR /app
COPY --from=build /out/ ./
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "Cerebro.dll"]
