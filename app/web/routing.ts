export interface RouteDefinition {
  id: string;
  path: string;
}
export interface HistoryPort {
  pushState(data: unknown, unused: string, url?: string | URL | null): void;
}
export interface LocationPort { readonly pathname: string; }
export function routeFromPath(path: string, routes: readonly RouteDefinition[]): string {
  return routes.find((route) => route.path === path)?.id ?? 'not-found';
}
export function createHistoryRouter(routes: readonly RouteDefinition[], history: HistoryPort, location: LocationPort, onRoute: (id: string) => void) {
  return {
    navigate(id: string): boolean {
      const destination = routes.find((route) => route.id === id);
      if (!destination) return false;
      history.pushState({}, '', destination.path);
      onRoute(destination.id);
      return true;
    },
    syncFromLocation(): void { onRoute(routeFromPath(location.pathname, routes)); },
  };
}
