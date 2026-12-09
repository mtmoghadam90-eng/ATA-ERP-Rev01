IF COL_LENGTH('dbo.users','assistantDailyBudgetRial') IS NULL
  ALTER TABLE [dbo].[users] ADD [assistantDailyBudgetRial] INT NULL;
IF COL_LENGTH('dbo.users','assistantMonthlyBudgetRial') IS NULL
  ALTER TABLE [dbo].[users] ADD [assistantMonthlyBudgetRial] INT NULL;
IF COL_LENGTH('dbo.assistant_usage','estimatedCostRial') IS NULL
  ALTER TABLE [dbo].[assistant_usage] ADD [estimatedCostRial] FLOAT NULL;
IF COL_LENGTH('dbo.assistant_usage','reservedCostRial') IS NULL
  ALTER TABLE [dbo].[assistant_usage] ADD [reservedCostRial] FLOAT NULL;
IF COL_LENGTH('dbo.assistant_usage','pending') IS NULL
  ALTER TABLE [dbo].[assistant_usage] ADD [pending] BIT NOT NULL CONSTRAINT [DF_assistant_usage_pending] DEFAULT 0;
