IF OBJECT_ID('dbo.assistant_conversations', 'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[assistant_conversations] (
    [id] NVARCHAR(36) NOT NULL CONSTRAINT [PK_assistant_conversations] PRIMARY KEY,
    [userId] NVARCHAR(36) NOT NULL,
    [accessEpoch] INT NOT NULL,
    [title] NVARCHAR(200) NOT NULL,
    [turns] NVARCHAR(MAX) NOT NULL,
    [revision] INT NOT NULL CONSTRAINT [DF_assistant_conversations_revision] DEFAULT 0,
    [lockId] NVARCHAR(36) NULL,
    [lockUntil] DATETIME2 NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [DF_assistant_conversations_createdAt] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL
  );
  CREATE INDEX [assistant_conversations_userId_accessEpoch_updatedAt_idx]
    ON [dbo].[assistant_conversations] ([userId], [accessEpoch], [updatedAt]);
END
