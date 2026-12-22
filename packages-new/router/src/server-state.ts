const notFoundRoutes = new WeakSet<object>();

export function markNotFoundRoute(route: object): void {
  notFoundRoutes.add(route);
}

export function isNotFoundRoute(route: object): boolean {
  return notFoundRoutes.has(route);
}
