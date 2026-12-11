import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Field, Select } from "../../theme/components";
import { COURSE_SPORT_CHOICES, type CourseSportChoice } from "./courseSports";

interface CourseSportFieldProps {
  value: CourseSportChoice;
  onChange: (choice: CourseSportChoice) => void;
}

export function CourseSportField({ value, onChange }: CourseSportFieldProps) {
  const id = useId();
  const { t } = useTranslation("course");
  return (
    <Field label={t("edit.sports")} htmlFor={id}>
      <Select id={id} value={value} onChange={event => {
        const choice = COURSE_SPORT_CHOICES.find(option => option === event.currentTarget.value);
        if (choice) onChange(choice);
      }}>
        {COURSE_SPORT_CHOICES.map(choice => <option key={choice} value={choice}>{t(`edit.sports.${choice}`)}</option>)}
      </Select>
    </Field>
  );
}
