/**
 * The residents HTTP adapter's observer surface: the three-way separated, GET-only
 * `/observer/v1/` routes and the standalone `society-observe` listener. This directory imports
 * the worker's read-side adapter; it is not itself an observation ACL and holds no state.
 */
export {
  OBSERVER_PREFIX,
  OBSERVER_ROUTES,
  OBSERVER_WRITE_METHODS,
  ObserverRequestError,
  isObserverPath,
  serveObserverRequest,
} from './routes';
export type { ObserverResponse } from './routes';
export { startObserverServer, OBSERVER_HTML_CSP } from './server';
export type { ObserverAsset, ObserverServerOptions } from './server';
export { observerProviders, type ObserverProviderSet } from './providers';
