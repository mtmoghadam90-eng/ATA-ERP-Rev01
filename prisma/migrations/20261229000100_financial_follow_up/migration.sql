ALTER TABLE [dbo].[tasks] ADD [financeFollowUpKey] NVARCHAR(240) NULL;

EXEC(N'CREATE UNIQUE INDEX [tasks_finance_follow_up_key] ON [dbo].[tasks] ([financeFollowUpKey])
WHERE [financeFollowUpKey] IS NOT NULL');

ALTER TABLE [dbo].[task_work_logs] ADD [nextActionText] NVARCHAR(2000) NULL,
    [nextActionDateJalali] NVARCHAR(10) NULL;
