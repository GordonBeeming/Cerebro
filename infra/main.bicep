import { names } from './names.bicep'

param location string = resourceGroup().location
param signalRSku 'Free_F1' | 'Standard_S1' = 'Free_F1'

var n = names(resourceGroup().id)

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: n.identity
  location: location
}

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: n.registry
  location: location
  sku: { name: 'Basic' }
  properties: { adminUserEnabled: false }
}

var acrPull = '7f951dda-4ed3-4680-a7ca-43fe172d538d'
resource pull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: registry
  name: guid(registry.id, identity.id, acrPull)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', acrPull)
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: n.vault
  location: location
  properties: {
    tenantId: subscription().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enablePurgeProtection: true
  }
}

var secretsUser = '4633458b-17de-408a-b874-0445c86b69e6'
resource readSecrets 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, identity.id, secretsUser)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', secretsUser)
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource network 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: 'vnet-cerebro-dev'
  location: location
  properties: {
    addressSpace: { addressPrefixes: ['10.72.0.0/16'] }
    subnets: [
      {
        name: 'apps'
        properties: {
          addressPrefix: '10.72.0.0/23'
          delegations: [
            {
              name: 'apps'
              properties: { serviceName: 'Microsoft.App/environments' }
            }
          ]
          serviceEndpoints: [
            { service: 'Microsoft.Sql' }
          ]
        }
      }
    ]
  }
}

var subnetId = resourceId('Microsoft.Network/virtualNetworks/subnets', network.name, 'apps')

resource hosting 'Microsoft.App/managedEnvironments@2025-07-01' = {
  name: n.hosting
  location: location
  properties: {
    publicNetworkAccess: 'Disabled'
    workloadProfiles: [
      { name: 'Consumption', workloadProfileType: 'Consumption' }
    ]
    vnetConfiguration: {
      infrastructureSubnetId: subnetId
      // Preserve the existing load balancer. Public access is disabled above.
      internal: false
    }
  }
}

// Only this application's database belongs here. Startup schema management
// runs as the Entra administrator of this dedicated logical server.
resource sql 'Microsoft.Sql/servers@2023-08-01' = {
  name: n.sql
  location: location
  properties: {
    version: '12.0'
    minimalTlsVersion: '1.2'
    publicNetworkAccess: 'Enabled'
    administrators: {
      administratorType: 'ActiveDirectory'
      principalType: 'Application'
      login: identity.name
      sid: identity.properties.principalId
      tenantId: subscription().tenantId
      azureADOnlyAuthentication: true
    }
  }
}

resource sqlAccess 'Microsoft.Sql/servers/virtualNetworkRules@2023-08-01' = {
  parent: sql
  name: 'apps'
  properties: { virtualNetworkSubnetId: subnetId }
}

resource database 'Microsoft.Sql/servers/databases@2023-08-01' = {
  parent: sql
  name: n.database
  location: location
  sku: { name: 'Basic', tier: 'Basic' }
  properties: { requestedBackupStorageRedundancy: 'Local' }
}

resource signalR 'Microsoft.SignalRService/signalR@2024-03-01' = {
  name: n.signalR
  location: location
  sku: { name: signalRSku, capacity: 1 }
  properties: {
    disableLocalAuth: true
    features: [
      { flag: 'ServiceMode', value: 'Default' }
    ]
  }
}

var appServer = '420fcaa2-552c-430f-98ca-3264be4806c7'
resource connect 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: signalR
  name: guid(signalR.id, identity.id, appServer)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', appServer)
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

output acrName string = registry.name
output acrLoginServer string = registry.properties.loginServer
output keyVaultName string = vault.name
output appUrl string = 'https://cerebro.gordonbeeming.dev'
output sqlServerFqdn string = sql.properties.fullyQualifiedDomainName
output managedIdentityClientId string = identity.properties.clientId
