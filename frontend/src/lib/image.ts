/**
 * Shrinks a photo in the browser before upload (max 1200 px, WebP), so a 6 MB phone
 * photo becomes ~100–200 KB and the free database stays small.
 */
export async function preparePhoto(file: File): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp|heic|heif|avif|gif)$/.test(file.type) && !/\.(jpe?g|png|webp|heic|avif)$/i.test(file.name)) {
    throw new Error('Choose a photo (JPEG, PNG or WebP).')
  }
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('That photo could not be read. Try a JPEG or PNG.')
  }
  const max = 1200
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height))
  const w = Math.round(bitmap.width * scale)
  const h = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  for (const [type, q] of [['image/webp', 0.84], ['image/jpeg', 0.84]] as const) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, q))
    if (blob && blob.type === type) {
      if (blob.size > 1.9 * 1024 * 1024) throw new Error('That photo is too large even after resizing.')
      return blob
    }
  }
  throw new Error('This browser could not prepare the photo.')
}
