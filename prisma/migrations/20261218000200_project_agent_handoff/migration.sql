ALTER TABLE [dbo].[project_items] ADD [requestKey] NVARCHAR(80), [requirement] NVARCHAR(MAX);
EXEC(N'UPDATE [dbo].[project_items] SET [requestKey] = [id]');
ALTER TABLE [dbo].[proforma_items] ADD [requestKey] NVARCHAR(80), [decision] NVARCHAR(MAX);
ALTER TABLE [dbo].[supplier_inquiry_items] ADD [requestKey] NVARCHAR(80), [quoteKey] NVARCHAR(36), [quoteLineKey] NVARCHAR(80), [validUntilJalali] NVARCHAR(10);
CREATE TABLE [dbo].[project_intake_history] (
  [userId] NVARCHAR(36) NOT NULL,
  [accessEpoch] INT NOT NULL,
  [projectId] NVARCHAR(36) NOT NULL,
  [messages] NVARCHAR(MAX) NOT NULL,
  [revision] INT NOT NULL CONSTRAINT [project_intake_history_revision_df] DEFAULT 0,
  CONSTRAINT [project_intake_history_pkey] PRIMARY KEY CLUSTERED ([userId], [accessEpoch], [projectId])
);
