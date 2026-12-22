// Idempotent table upgrades, run in order at startup. Every statement must be safe to
// run again and must only ever add things: existing rows are never changed or removed.
const addColumn = (table, column, definition) =>
  `IF COL_LENGTH('dbo.${table}', '${column}') IS NULL ALTER TABLE dbo.${table} ADD ${column} ${definition};`;

module.exports = [
  `IF OBJECT_ID('dbo.Users', 'U') IS NULL
   CREATE TABLE dbo.Users (
     UserID INT IDENTITY(1,1) PRIMARY KEY,
     Username VARCHAR(50) UNIQUE NOT NULL,
     PasswordHash VARCHAR(255) NOT NULL,
     Role VARCHAR(20) DEFAULT 'Employee',
     CreatedAt DATETIME DEFAULT GETDATE()
   );`,
  addColumn('Users', 'IsActive', 'BIT NOT NULL CONSTRAINT DF_Users_IsActive DEFAULT 1'),
  addColumn('Users', 'MustChangePassword', 'BIT NOT NULL CONSTRAINT DF_Users_MustChange DEFAULT 0'),
  addColumn('Users', 'RecoveryHash', 'VARCHAR(255) NULL'),
  addColumn('Users', 'TotpSecret', 'VARCHAR(64) NULL'),
  addColumn('Users', 'TotpEnabled', 'BIT NOT NULL CONSTRAINT DF_Users_Totp DEFAULT 0'),
  addColumn('Users', 'TotpLastStep', 'BIGINT NULL'),
  addColumn('Users', 'LastLoginAt', 'DATETIME NULL'),
  `IF OBJECT_ID('dbo.ActivityLogs', 'U') IS NULL
   CREATE TABLE dbo.ActivityLogs (
     LogID INT IDENTITY(1,1) PRIMARY KEY,
     UserID INT NULL,
     Username VARCHAR(50) NULL,
     Category VARCHAR(30) NOT NULL,
     ActionTitle NVARCHAR(150) NOT NULL,
     Details NVARCHAR(500) NULL,
     CreatedAt DATETIME DEFAULT GETDATE()
   );`,
  `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ActivityLogs_CreatedAt')
   CREATE INDEX IX_ActivityLogs_CreatedAt ON dbo.ActivityLogs (CreatedAt DESC);`,
  `IF OBJECT_ID('dbo.Candidates', 'U') IS NULL
   CREATE TABLE dbo.Candidates (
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
     CONSTRAINT FK_Candidates_Users FOREIGN KEY (UserID) REFERENCES dbo.Users (UserID)
   );`,
  // Requests to be added to a private Slack channel or a ClickUp task; someone with access approves them.
  `IF OBJECT_ID('dbo.AccessRequests', 'U') IS NULL
   CREATE TABLE dbo.AccessRequests (
     RequestID INT IDENTITY(1,1) PRIMARY KEY,
     Provider VARCHAR(10) NOT NULL,             -- slack | clickup
     TeamID VARCHAR(40) NOT NULL,               -- Slack workspace or ClickUp Workspace ('' when not known)
     TargetID VARCHAR(64) NOT NULL,             -- channel ID, task ID or custom task ID
     TargetName NVARCHAR(200) NULL,
     RequesterID INT NOT NULL,
     RequesterName VARCHAR(50) NOT NULL,
     RequesterExternalID VARCHAR(64) NOT NULL,  -- the requester's own Slack or ClickUp user ID
     RequesterLabel NVARCHAR(150) NULL,         -- the requester's name in Slack or ClickUp
     RequesterEmail NVARCHAR(254) NULL,         -- the requester's email there, for a ClickUp Workspace invite
     Note NVARCHAR(300) NULL,
     Status VARCHAR(10) NOT NULL CONSTRAINT DF_AccessRequests_Status DEFAULT 'pending',
     DecidedBy VARCHAR(50) NULL,
     CreatedAt DATETIME NOT NULL CONSTRAINT DF_AccessRequests_CreatedAt DEFAULT GETDATE(),
     DecidedAt DATETIME NULL,
     CONSTRAINT FK_AccessRequests_Users FOREIGN KEY (RequesterID) REFERENCES dbo.Users (UserID)
   );`,
  `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_AccessRequests_Open')
   CREATE INDEX IX_AccessRequests_Open ON dbo.AccessRequests (Provider, Status, CreatedAt DESC);`,
  // Team data shared by everyone who hires: new hires, jobs, onboarding checklist and more (team-store.js).
  `IF OBJECT_ID('dbo.TeamItems', 'U') IS NULL
   CREATE TABLE dbo.TeamItems (
     Kind VARCHAR(20) NOT NULL,
     ItemID NVARCHAR(100) NOT NULL,
     Data NVARCHAR(MAX) NOT NULL,
     UpdatedBy INT NULL,
     UpdatedAt DATETIME NOT NULL CONSTRAINT DF_TeamItems_UpdatedAt DEFAULT GETDATE(),
     CONSTRAINT PK_TeamItems PRIMARY KEY (Kind, ItemID)
   );`,
  // Failed sign-ins per username, so a lock survives closing OmniDesk and holds on every PC.
  `IF OBJECT_ID('dbo.LoginLimits', 'U') IS NULL
   CREATE TABLE dbo.LoginLimits (
     LimitKey NVARCHAR(120) NOT NULL PRIMARY KEY,
     Failures INT NOT NULL,
     LockedUntilMs BIGINT NOT NULL CONSTRAINT DF_LoginLimits_Locked DEFAULT 0,
     UpdatedAt DATETIME NOT NULL CONSTRAINT DF_LoginLimits_UpdatedAt DEFAULT GETDATE()
   );`,
  `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ActivityLogs_User')
   CREATE INDEX IX_ActivityLogs_User ON dbo.ActivityLogs (UserID, CreatedAt DESC);`
];
