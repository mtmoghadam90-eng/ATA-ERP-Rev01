IF OBJECT_ID('dbo.assistant_usage', 'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[assistant_usage] (
    [id] NVARCHAR(36) NOT NULL CONSTRAINT [PK_assistant_usage] PRIMARY KEY,
    [userId] NVARCHAR(36) NOT NULL,
    [feature] NVARCHAR(40) NOT NULL,
    [model] NVARCHAR(300) NOT NULL,
    [promptTokens] INT NULL,
    [completionTokens] INT NULL,
    [ok] BIT NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [DF_assistant_usage_createdAt] DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX [assistant_usage_userId_createdAt_idx] ON [dbo].[assistant_usage] ([userId], [createdAt]);
END
