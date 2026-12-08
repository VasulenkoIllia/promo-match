import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FieldError } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import type { Grade } from "@/core/api";

const GRADES: Grade[] = ["exact", "suitable", "wrong"];

interface ResultGradeProps {
  // For the group's accessible name: the cards show up to 100 of these
  modelName: string;
  grade: Grade | null;
  // Rejects when the grade was not saved: it then stays as it was, and the card says so
  onChange: (grade: Grade | null) => Promise<void>;
}

// A manager's grade of one result; the grade picked again is taken back, so a click by mistake
// leaves nothing behind
export function ResultGrade({ modelName, grade, onChange }: ResultGradeProps) {
  const { t } = useTranslation();
  const [isPending, setIsPending] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);

  const pick = async (picked: Grade) => {
    setIsPending(true);
    setHasFailed(false);
    try {
      await onChange(picked === grade ? null : picked);
    } catch (error) {
      console.error(error);
      setHasFailed(true);
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="w-full space-y-1">
      <div role="group" aria-label={t("grades.label", { name: modelName })} className="flex flex-wrap gap-1.5">
        {GRADES.map((each) => (
          <Button
            key={each}
            type="button"
            size="sm"
            variant={each === grade ? "default" : "outline"}
            className="relative touch-target"
            aria-pressed={each === grade}
            disabled={isPending}
            focusableWhenDisabled
            onClick={() => void pick(each)}
          >
            {t(`grades.names.${each}`)}
          </Button>
        ))}
      </div>
      {hasFailed ? <FieldError>{t("grades.failed")}</FieldError> : null}
    </div>
  );
}
