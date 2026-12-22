-- Creates the OmniDesk database. OmniDesk adds any missing column or table itself at startup
-- (main/migrations.js), so an older database needs no manual change.
IF NOT EXISTS (SELECT * FROM sys.databases WHERE name = 'OmniDeskDB')
BEGIN
    CREATE DATABASE OmniDeskDB;
END
GO

USE OmniDeskDB;
GO

IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='Users' AND xtype='U')
BEGIN
    CREATE TABLE Users (
        UserID INT IDENTITY(1,1) PRIMARY KEY,
        Username VARCHAR(50) UNIQUE NOT NULL,
        PasswordHash VARCHAR(255) NOT NULL,
        Role VARCHAR(20) DEFAULT 'Employee',
        CreatedAt DATETIME DEFAULT GETDATE(),
        IsActive BIT NOT NULL CONSTRAINT DF_Users_IsActive DEFAULT 1,
        MustChangePassword BIT NOT NULL CONSTRAINT DF_Users_MustChange DEFAULT 0,
        RecoveryHash VARCHAR(255) NULL,
        TotpSecret VARCHAR(64) NULL,
        TotpEnabled BIT NOT NULL CONSTRAINT DF_Users_Totp DEFAULT 0,
        TotpLastStep BIGINT NULL,
        LastLoginAt DATETIME NULL
    );
END
GO

-- No default admin account ships with OmniDesk (a known password in the repo would
-- let anyone sign in). The FIRST account registered from the login screen on an
-- empty database becomes the Admin. To promote someone later, run:
--   UPDATE Users SET Role = 'Admin' WHERE Username = '<their-username>';

IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='ActivityLogs' AND xtype='U')
BEGIN
    CREATE TABLE ActivityLogs (
        LogID INT IDENTITY(1,1) PRIMARY KEY,
        UserID INT NULL,
        Username VARCHAR(50) NULL,
        Category VARCHAR(30) NOT NULL,
        ActionTitle NVARCHAR(150) NOT NULL,
        Details NVARCHAR(500) NULL,
        CreatedAt DATETIME DEFAULT GETDATE()
    );
    CREATE INDEX IX_ActivityLogs_CreatedAt ON ActivityLogs (CreatedAt DESC);
    CREATE INDEX IX_ActivityLogs_User ON ActivityLogs (UserID, CreatedAt DESC);
END
GO

IF OBJECT_ID('dbo.Candidates', 'U') IS NULL
BEGIN
    CREATE TABLE Candidates (
        UserID INT NOT NULL,
        CandidateID NVARCHAR(100) NOT NULL,
        Name NVARCHAR(150) NOT NULL,
        Email NVARCHAR(254) NULL,
        JobTitle NVARCHAR(200) NULL,
        Stage VARCHAR(20) NOT NULL,
        Rating TINYINT NULL,
        NextInterviewAt DATETIME NULL,
        HiredFor NVARCHAR(200) NULL,
        Details NVARCHAR(MAX) NOT NULL, -- full record as JSON: notes, interviews, resume, source email
        UpdatedAt DATETIME NOT NULL CONSTRAINT DF_Candidates_UpdatedAt DEFAULT GETDATE(),
        CONSTRAINT PK_Candidates PRIMARY KEY (UserID, CandidateID),
        CONSTRAINT FK_Candidates_Users FOREIGN KEY (UserID) REFERENCES Users (UserID)
    );
END
GO

-- Requests to be added to a private Slack channel or a ClickUp task; someone with access approves them.
IF OBJECT_ID('dbo.AccessRequests', 'U') IS NULL
BEGIN
    CREATE TABLE AccessRequests (
        RequestID INT IDENTITY(1,1) PRIMARY KEY,
        Provider VARCHAR(10) NOT NULL,
        TeamID VARCHAR(40) NOT NULL,
        TargetID VARCHAR(64) NOT NULL,
        TargetName NVARCHAR(200) NULL,
        RequesterID INT NOT NULL,
        RequesterName VARCHAR(50) NOT NULL,
        RequesterExternalID VARCHAR(64) NOT NULL,
        RequesterLabel NVARCHAR(150) NULL,
        RequesterEmail NVARCHAR(254) NULL,
        Note NVARCHAR(300) NULL,
        Status VARCHAR(10) NOT NULL CONSTRAINT DF_AccessRequests_Status DEFAULT 'pending',
        DecidedBy VARCHAR(50) NULL,
        CreatedAt DATETIME NOT NULL CONSTRAINT DF_AccessRequests_CreatedAt DEFAULT GETDATE(),
        DecidedAt DATETIME NULL,
        CONSTRAINT FK_AccessRequests_Users FOREIGN KEY (RequesterID) REFERENCES Users (UserID)
    );
    CREATE INDEX IX_AccessRequests_Open ON AccessRequests (Provider, Status, CreatedAt DESC);
END
GO

-- Team data shared by everyone who hires (new hires, jobs, onboarding checklist and more).
IF OBJECT_ID('dbo.TeamItems', 'U') IS NULL
BEGIN
    CREATE TABLE TeamItems (
        Kind VARCHAR(20) NOT NULL,
        ItemID NVARCHAR(100) NOT NULL,
        Data NVARCHAR(MAX) NOT NULL,
        UpdatedBy INT NULL,
        UpdatedAt DATETIME NOT NULL CONSTRAINT DF_TeamItems_UpdatedAt DEFAULT GETDATE(),
        CONSTRAINT PK_TeamItems PRIMARY KEY (Kind, ItemID)
    );
END
GO

-- Failed sign-ins per username, so a lock survives closing OmniDesk and holds on every PC.
IF OBJECT_ID('dbo.LoginLimits', 'U') IS NULL
BEGIN
    CREATE TABLE LoginLimits (
        LimitKey NVARCHAR(120) NOT NULL PRIMARY KEY,
        Failures INT NOT NULL,
        LockedUntilMs BIGINT NOT NULL CONSTRAINT DF_LoginLimits_Locked DEFAULT 0,
        UpdatedAt DATETIME NOT NULL CONSTRAINT DF_LoginLimits_UpdatedAt DEFAULT GETDATE()
    );
END
GO
