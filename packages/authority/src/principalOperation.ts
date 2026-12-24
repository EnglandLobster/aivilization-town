/** Domain-owned arguments, frozen by the application; no executable code or authority supplied by the caller. */
export type PrincipalValue =
  | null
  | boolean
  | number
  | string
  | readonly PrincipalValue[]
  | { readonly [key: string]: PrincipalValue };
export type PrincipalOperationRequest = {
  readonly resourceKind: string;
  readonly resourceId: string;
  readonly resourceRevision: number;
  readonly controlVersion: number;
  readonly operation: {
    readonly capability: string;
    readonly arguments: Readonly<Record<string, PrincipalValue>>;
  };
};
