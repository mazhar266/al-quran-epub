// Build-time stand-in for '@angular/core' (esbuild alias, see ../../build.mjs).
//
// The vendored upstream services only use Angular for dependency-injection
// metadata: `@Injectable({ providedIn: 'root' })` on QuranTextService and
// TajweedService, and `new InjectionToken(...)` for MUSHAFLAYOUTTYPE. The fork
// constructs the services directly, so the decorator is a no-op and the token
// is an inert marker object.

export function Injectable(_options?: unknown) {
  return function <T>(target: T): T {
    return target;
  };
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export class InjectionToken<T> {
  constructor(public readonly description: string) {}
  toString(): string {
    return `InjectionToken ${this.description}`;
  }
}
