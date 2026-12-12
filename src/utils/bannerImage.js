// Reads a picked photo into a base64 data URL for a banner. Large photos are
// scaled to 1600px wide and re-encoded as JPEG so the upload stays small; the
// backend stores the data URL as-is (no S3) and caps it at 5 MB.
const MAX_WIDTH = 1600;

export function fileToBannerDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\/(png|jpe?g|webp|gif)$/i.test(file.type)) {
      reject(new Error('Choose a PNG, JPEG, WebP or GIF photo.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that photo.'));
    reader.onload = () => {
      const original = String(reader.result);
      if (/gif/i.test(file.type)) { resolve(original); return; }
      const img = new Image();
      img.onerror = () => reject(new Error('That file is not a valid photo.'));
      img.onload = () => {
        if (img.width <= MAX_WIDTH && file.size < 400 * 1024) { resolve(original); return; }
        const scale = Math.min(1, MAX_WIDTH / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = original;
    };
    reader.readAsDataURL(file);
  });
}
