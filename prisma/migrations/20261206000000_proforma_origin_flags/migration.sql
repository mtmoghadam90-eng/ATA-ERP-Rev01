ALTER TABLE [dbo].[proformas]
ADD [showOriginFlags] BIT NOT NULL CONSTRAINT [proformas_showOriginFlags_df] DEFAULT 0;

ALTER TABLE [dbo].[proforma_items] ADD [originCountryCode] NVARCHAR(2) NULL;
