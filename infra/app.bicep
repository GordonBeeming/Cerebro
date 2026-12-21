import { names } from './names.bicep'

param location string = resourceGroup().location
@minLength(1)
param imageTag string
@minLength(1)
param auth0Domain string
@minLength(1)
param auth0Audience string
@minLength(1)
param auth0ClientId string
@minLength(1)
param auth0OwnerSubject string
@secure()
@minLength(32)
param tunnelToken string
@secure()
@minLength(32)
param ingestionKey string

var n = names(resourceGroup().id)
resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: n.registry
}
resource hosting 'Microsoft.App/managedEnvironments@2024-03-01' existing = {
  name: n.hosting
}
resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' existing = {
  name: n.identity
}
resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: n.vault
}
resource sql 'Microsoft.Sql/servers@2023-08-01' existing = {
  name: n.sql
}
resource signalR 'Microsoft.SignalRService/signalR@2024-03-01' existing = {
  name: n.signalR
}

resource ingestion 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'ingestion-key'
  properties: { value: ingestionKey }
}

resource tunnel 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'cloudflare-tunnel-token'
  properties: { value: tunnelToken }
}

var client = identity.properties.clientId
var port = 8080
var loginServer = registry.properties.loginServer
var sqlConnection = 'Server=tcp:${sql.properties.fullyQualifiedDomainName},1433;Initial Catalog=${n.database};Encrypt=True;TrustServerCertificate=False;Authentication=Active Directory Managed Identity;User Id=${client};Connection Timeout=30;'
var signalRConnection = 'Endpoint=https://${signalR.properties.hostName};AuthType=azure.msi;ClientId=${client};Version=1.0;'

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: n.app
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    managedEnvironmentId: hosting.id
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: false
        targetPort: port
        allowInsecure: false
        transport: 'auto'
      }
      registries: [
        { server: loginServer, identity: identity.id }
      ]
      secrets: [
        {
          name: ingestion.name
          identity: identity.id
          keyVaultUrl: ingestion.properties.secretUri
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'cerebro'
          image: '${loginServer}/cerebro:${imageTag}'
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'ASPNETCORE_HTTP_PORTS', value: string(port) }
            { name: 'AZURE_CLIENT_ID', value: client }
            { name: 'ConnectionStrings__cerebro', value: sqlConnection }
            { name: 'Auth0__Domain', value: auth0Domain }
            { name: 'Auth0__Audience', value: auth0Audience }
            { name: 'Auth0__ClientId', value: auth0ClientId }
            { name: 'Auth0__OwnerSubject', value: auth0OwnerSubject }
            { name: 'Cerebro__IngestionKey', secretRef: ingestion.name }
            { name: 'Azure__SignalR__ConnectionString', value: signalRConnection }
          ]
          probes: [
            {
              type: 'Startup'
              httpGet: { path: '/health/live', port: port }
              periodSeconds: 5
              failureThreshold: 48
              timeoutSeconds: 3
            }
            {
              type: 'Liveness'
              httpGet: { path: '/health/live', port: port }
              periodSeconds: 15
              failureThreshold: 4
              timeoutSeconds: 3
            }
            {
              type: 'Readiness'
              httpGet: { path: '/health/ready', port: port }
              periodSeconds: 10
              failureThreshold: 3
              timeoutSeconds: 5
            }
          ]
        }
      ]
      scale: {
        minReplicas: 0
        maxReplicas: 1
      }
    }
  }
}

resource connector 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'ca-cerebro-tunnel-dev'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    managedEnvironmentId: hosting.id
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      secrets: [
        {
          name: tunnel.name
          identity: identity.id
          keyVaultUrl: tunnel.properties.secretUriWithVersion
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'cloudflared'
          image: 'docker.io/cloudflare/cloudflared@sha256:1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4'
          command: [ 'cloudflared', 'tunnel', '--no-autoupdate', '--metrics', '0.0.0.0:2000', 'run' ]
          env: [
            { name: 'TUNNEL_TOKEN', secretRef: tunnel.name }
          ]
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          probes: [
            {
              type: 'Readiness'
              httpGet: { path: '/ready', port: 2000 }
              periodSeconds: 10
              failureThreshold: 3
              timeoutSeconds: 3
            }
          ]
        }
      ]
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

output tunnelOrigin string = 'https://${app.properties.configuration.ingress.fqdn}'
output appUrl string = 'https://cerebro.gordonbeeming.dev'
