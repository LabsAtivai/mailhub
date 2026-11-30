import { realtimeBus } from '../../lib/realtimeBus'

export type CrmEvent = 'crm:box' | 'crm:pipeline'

export function publish(event: CrmEvent, payload: Record<string, unknown>) {
  realtimeBus.emit(event, payload)
}
