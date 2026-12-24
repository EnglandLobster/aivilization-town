/** A parcel stays selectable before its building exists and after it changes hands. */
export type Selection = { kind: 'person' | 'site' | 'parcel'; id: string };
