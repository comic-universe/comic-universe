/** Home with the library's catalog over the whole window. Same route, so Home stays mounted. */
export const LIBRARY_ROUTE = '/?library'

/** Whether the catalog is what shows now, for code outside React. */
export const isLibraryRoute = () => window.location.hash === `#${LIBRARY_ROUTE}`

/** Before the first render, so the app starts on the catalog instead of jumping to it. */
export const startOnLibrary = (start: boolean) => {
  const { hash } = window.location
  // Only the home screen: a reload in the reader stays there.
  if (hash && hash !== '#/' && !isLibraryRoute()) return
  window.history.replaceState(null, '', `#${start ? LIBRARY_ROUTE : '/'}`)
}
