const KEY = 'aivilization.observer-token';

/** The observer's token: from the address once, then kept for this tab only. Never sent elsewhere. */
export const storedToken = (): string =>
  new URL(location.href).searchParams.get('token') || sessionStorage.getItem(KEY) || '';
export const keepToken = (token: string): void => sessionStorage.setItem(KEY, token);
