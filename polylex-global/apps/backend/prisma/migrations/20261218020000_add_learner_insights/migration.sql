-- AlterTable
ALTER TABLE "path_templates" ADD COLUMN "personalization" JSONB;

-- CreateTable
CREATE TABLE "learner_insights" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "language_id" TEXT NOT NULL,
    "signals" JSONB NOT NULL,
    "insight" JSONB,
    "review_count" INTEGER NOT NULL DEFAULT 0,
    "generated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "learner_insights_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "learner_insights_user_id_language_id_key" ON "learner_insights"("user_id", "language_id");

-- AddForeignKey
ALTER TABLE "learner_insights" ADD CONSTRAINT "learner_insights_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learner_insights" ADD CONSTRAINT "learner_insights_language_id_fkey" FOREIGN KEY ("language_id") REFERENCES "languages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
