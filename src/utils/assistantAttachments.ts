export const MAX_ASSISTANT_ATTACHMENTS = 3;
export const MAX_ASSISTANT_ATTACHMENT_BYTES = 12 * 1024 * 1024;
const supported = /\.(pdf|xlsx|xls|xlsm|csv|txt|md|json|xml|html?|png|jpe?g|webp|gif)$/i;
export function assistantAttachmentProblem(file: {name:string;size:number}): string | null {
  if (!supported.test(file.name)) return `پسوند فایل «${file.name}» برای تحلیل پشتیبانی نمی‌شود.`;
  if (file.size > MAX_ASSISTANT_ATTACHMENT_BYTES) return `فایل «${file.name}» بیشتر از ۱۲ مگابایت است.`;
  return null;
}
