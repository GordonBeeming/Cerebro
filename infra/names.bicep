// The original Azure resource names must stay stable across releases.
@export()
func names(groupId string) object => {
  app: 'ca-cerebro-dev'
  identity: 'id-cerebro-dev'
  hosting: 'cae-cerebro-dev'
  registry: 'acrcerebrodev${uniqueString(groupId)}'
  vault: 'kv-cb-dev-${uniqueString(groupId)}'
  sql: 'sql-cerebro-dev-${uniqueString(groupId)}'
  database: 'cerebro'
  signalR: 'signalr-cerebro-dev-${uniqueString(groupId)}'
}
