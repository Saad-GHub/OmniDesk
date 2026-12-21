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
   );`
];
