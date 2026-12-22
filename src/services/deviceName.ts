/**
 * This device's name as the website lists it: the computer's name, or on Android the model
 * (read by Rust's `get_machine_hostname`). Null outside the app or when it has none.
 */
export async function readDeviceName(): Promise<string | null> {
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    const name = (await invoke<string>('get_machine_hostname')).trim()
    // The website takes names up to 100 characters.
    return name ? name.slice(0, 100) : null
  } catch {
    return null
  }
}
