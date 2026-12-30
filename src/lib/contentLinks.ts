/** Routes for content ids (concept links, drill hub, mission list). */
export function drillPath(id: string): string {
  if (id.startsWith('tracer.')) return `/drills/tracer/${id}`;
  if (id.startsWith('blast.')) return `/drills/blast/${id}`;
  return `/drills/commands/${id}`;
}

export function conceptPath(id: string): string {
  return `/lab/${id.split('.')[0] ?? ''}/${id}`;
}
