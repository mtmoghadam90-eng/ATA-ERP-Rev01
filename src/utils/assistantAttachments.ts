import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "./uploadLimits";

export const MAX_ASSISTANT_ATTACHMENTS = 3;
export const MAX_ADVISOR_ATTACHMENTS = 10;
export const MAX_ASSISTANT_ATTACHMENT_BYTES = 12 * 1024 * 1024;
export const MAX_ASSISTANT_ATTACHMENT_BATCH_BYTES = MAX_ASSISTANT_ATTACHMENTS * MAX_ASSISTANT_ATTACHMENT_BYTES;
const supported = /\.(pdf|xlsx|xls|xlsm|csv|txt|md|json|xml|html?|png|jpe?g|webp|gif)$/i;
function attachmentProblem(file: {name:string;size:number}, library: boolean): string | null {
  if (!supported.test(file.name)) return `پسوند فایل «${file.name}» برای تحلیل پشتیبانی نمی‌شود.`;
  if (file.size > (library ? MAX_UPLOAD_BYTES : MAX_ASSISTANT_ATTACHMENT_BYTES)) {
    return `فایل «${file.name}» بیشتر از ${library ? MAX_UPLOAD_LABEL : "۱۲ مگابایت"} است.`;
  }
  return null;
}
export const assistantAttachmentProblem = (file: {name:string;size:number}) => attachmentProblem(file, false);
export const advisorLibraryAttachmentProblem = (file: {name:string;size:number}) => attachmentProblem(file, true);
