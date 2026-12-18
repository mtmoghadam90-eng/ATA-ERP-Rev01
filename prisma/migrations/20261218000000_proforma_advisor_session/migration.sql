CREATE TABLE [dbo].[proforma_advisor_sessions] (
  [userId] NVARCHAR(36) NOT NULL,
  [accessEpoch] INT NOT NULL,
  [projectId] NVARCHAR(36) NOT NULL,
  [quoteKey] NVARCHAR(36) NOT NULL,
  [revision] INT NOT NULL CONSTRAINT [proforma_advisor_sessions_revision_df] DEFAULT 0,
  [state] NVARCHAR(MAX) NOT NULL,
  [updatedAt] DATETIME2 NOT NULL,
  CONSTRAINT [proforma_advisor_sessions_pkey] PRIMARY KEY CLUSTERED ([userId], [accessEpoch], [projectId], [quoteKey])
);
