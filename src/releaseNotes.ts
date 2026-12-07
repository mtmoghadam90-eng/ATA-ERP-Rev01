interface ReleaseNote {
  id: number;
  date: string;
  changes: readonly { title: string; description: string }[];
}

// Add new releases at the top with a higher ID, even for releases on the same day.
// Keep published IDs stable because the header remembers the latest one each user saw.
export const RELEASE_NOTES: readonly ReleaseNote[] = [
  {
    id: 1,
    date: '2026-12-07',
    changes: [
      {
        title: 'تازه‌های برنامه در هدر',
        description: 'نقطهٔ قرمز کنار آیکون «تازه‌ها» یعنی به‌روزرسانی جدیدی دارید. روی آیکون بزنید تا تاریخ و خلاصهٔ تغییرات را ببینید و نقطهٔ قرمز خاموش شود.',
      },
      {
        title: 'دسترسی به هدر در موبایل',
        description: 'در نمایشگرهای باریک، برنامه با منوی کناری بسته باز می‌شود تا ابزارهای هدر در دسترس باشند. برای باز کردن منو، روی آیکون منو در سمت راست هدر بزنید.',
      },
    ],
  },
];
