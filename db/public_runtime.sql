-- Prepare a separately revocable release credential. Apply as an authorized
-- database operator only. Does not touch ledger rows or owner login.
-- PostgreSQL 16+ explicit membership options prevent ambient inheritance.
BEGIN;
CREATE ROLE income_public NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT income_cloud TO income_public WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;
COMMIT;
-- Set a password and LOGIN separately, via an approved secure credential
-- workflow. Do not put either in this migration or change income_cloud.
