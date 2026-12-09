import { useEffect, useState } from 'react';
import { usersApi, type UserAssistantUsage } from '../api/users';

export default function UserAssistantUsagePanel({ userId }: { userId: string }) {
  const [usage,setUsage] = useState<UserAssistantUsage | null>(null);
  const [failed,setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    usersApi.assistantUsage(userId,controller.signal).then(result => {if (!controller.signal.aborted) setUsage(result);})
      .catch(() => {if (!controller.signal.aborted) setFailed(true);});
    return () => controller.abort();
  },[userId]);
  const fmt = (n: number) => n.toLocaleString('fa-IR');
  return <section className="space-y-2 pt-4 border-t border-slate-100">
    <h3 className="text-sm font-bold text-slate-700">مصرف هوش مصنوعی</h3>
    {failed ? <p className="text-xs text-rose-700">خواندن مصرف ناموفق بود.</p> : !usage ? <p className="text-xs text-slate-500">در حال دریافت…</p> :
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {([['۲۴ ساعت گذشته',usage.day],['۳۰ روز گذشته',usage.month]] as const).map(([label,p]) => <div key={label} className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1 text-xs">
          <h4 className="font-bold">{label}</h4>
          <div>فراخوانی مدل: {fmt(p.calls)}</div>
          <div>توکن ورودی: {fmt(p.promptTokens)}</div>
          <div>توکن خروجی: {fmt(p.completionTokens)}</div>
          <div>هزینه تخمینی ثبت‌شده: {fmt(p.estimatedCostRial ?? 0)} ریال</div>
          <div>رزرو/مصرف نامشخص با تعرفه: {fmt(p.reservedCostRial ?? 0)} ریال</div>
          {!!p.unpricedCalls && <div className="text-amber-700">فراخوانی بدون تعرفه: {fmt(p.unpricedCalls)}</div>}
          <div>فراخوانی ناموفق: {fmt(p.failedCalls)}</div>
          {p.unknownCalls > 0 && <div className="text-amber-700">بدون آمار کامل توکن: {fmt(p.unknownCalls)}</div>}
        </div>)}
      </div>}
    <p className="text-[11px] text-slate-500">فقط مصرف گزارش‌شده از زمان نصب این قابلیت؛ آمار ممکن است با صورت‌حساب سرویس تفاوت داشته باشد. سقف مصرف بر مبنای هزینه تخمینی و رزروهای محاسبه‌شده اعمال می‌شود. فراخوانی‌های پیش از تعیین تعرفه در هزینه محاسبه نمی‌شوند.</p>
  </section>;
}
