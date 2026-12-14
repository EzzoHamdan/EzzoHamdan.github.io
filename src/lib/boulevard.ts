/** Centreline of the Amman viaduct in skyline coordinates. */
export const road = (x: number) => Math.round(10 * (290 + 10 * Math.cos(x / 85) + 5 * Math.sin(x / 50))) / 10;
