-- Creates the SQL Server login OmniDesk uses, with access to the OmniDesk database only.
-- Run it once as an administrator (for example in SSMS), after replacing the password below.
-- Then put DB_USER=omnidesk_app and that password in .env.
USE master;
GO
IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = 'omnidesk_app')
    CREATE LOGIN omnidesk_app WITH PASSWORD = 'CHANGE-ME-to-a-long-password', CHECK_POLICY = ON;
GO
IF DB_ID('OmniDeskDB') IS NULL CREATE DATABASE OmniDeskDB;
GO
USE OmniDeskDB;
GO
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = 'omnidesk_app')
    CREATE USER omnidesk_app FOR LOGIN omnidesk_app;
GO
-- Read and write rows, and create the new tables OmniDesk adds when it is updated.
ALTER ROLE db_datareader ADD MEMBER omnidesk_app;
ALTER ROLE db_datawriter ADD MEMBER omnidesk_app;
ALTER ROLE db_ddladmin ADD MEMBER omnidesk_app;
GO
