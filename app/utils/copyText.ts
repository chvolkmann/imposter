/** Copies text and resolves to whether that worked. */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  }
  catch {
    // The clipboard API is missing on plain http, which is how home networks are used.
    const field = document.createElement('textarea')
    field.value = text
    field.readOnly = true
    field.style.cssText = 'position:fixed;top:0;opacity:0;font-size:16px'
    document.body.append(field)
    field.select()
    field.setSelectionRange(0, text.length)
    const copied = document.execCommand('copy')
    field.remove()
    return copied
  }
}
