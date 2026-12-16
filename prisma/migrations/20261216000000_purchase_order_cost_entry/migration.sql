ALTER TABLE [dbo].[purchase_orders] ADD
    [domesticShippingRial] DECIMAL(19, 2) NOT NULL CONSTRAINT [purchase_orders_domesticShippingRial_df] DEFAULT 0,
    [additionalCosts] NVARCHAR(MAX) NULL,
    [marketRateSnapshots] NVARCHAR(MAX) NULL;

ALTER TABLE [dbo].[exchange_rates] ADD [source] NVARCHAR(20) NULL;
