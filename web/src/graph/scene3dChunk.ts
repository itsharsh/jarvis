/** The 3D view, fetched only when it is drawn. On its own so a test can make the fetch fail. */
export const scene3dChunk = () => import('./Scene3D');
