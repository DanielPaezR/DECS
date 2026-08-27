-- CreateEnum
CREATE TYPE "ActivityCategory" AS ENUM ('COCINA', 'SALA', 'CUARTO_PRINCIPAL', 'CUARTO_SECUNDARIO', 'BANIO', 'EXTERIOR', 'GARAJE', 'OTRO');

-- AlterTable
ALTER TABLE "activities" ADD COLUMN     "category" "ActivityCategory";
