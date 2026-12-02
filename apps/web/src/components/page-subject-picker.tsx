import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import {
  pageSubjectKey,
  type PageSubjectType,
} from "@workspace/api/page-access"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"

/** A User or Role a Page can name as an admin or permission holder. */
export type SubjectCandidate = {
  type: PageSubjectType
  id: string
  name: string
}

/**
 * The grouped User/Role subject picker shared by the Access settings and
 * Create Page dialogs. It emits the parsed `{ type, id, name }` candidate
 * instead of the `"type:id"` string, so the string is parsed in one place.
 */
export function PageSubjectPicker({
  candidates,
  value,
  onSelect,
  ariaLabel,
}: {
  candidates: SubjectCandidate[]
  value: SubjectCandidate | null
  onSelect: (subject: SubjectCandidate) => void
  ariaLabel: string
}) {
  const { t } = useTranslation()
  const byKey = useMemo(
    () =>
      new Map(
        candidates.map((candidate) => [
          pageSubjectKey(candidate.type, candidate.id),
          candidate,
        ])
      ),
    [candidates]
  )

  return (
    <Select
      value={value ? pageSubjectKey(value.type, value.id) : ""}
      onValueChange={(selected) => {
        const candidate = byKey.get(selected ?? "")
        if (candidate) onSelect(candidate)
      }}
    >
      <SelectTrigger
        size="sm"
        className="min-w-0 flex-1"
        aria-label={ariaLabel}
      >
        <SelectValue placeholder={t("accessSettings.subject")} />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>{t("accessSettings.users")}</SelectLabel>
          {candidates
            .filter((candidate) => candidate.type === "user")
            .map((candidate) => (
              <SelectItem
                key={pageSubjectKey(candidate.type, candidate.id)}
                value={pageSubjectKey(candidate.type, candidate.id)}
              >
                {candidate.name}
              </SelectItem>
            ))}
        </SelectGroup>
        <SelectGroup>
          <SelectLabel>{t("accessSettings.roles")}</SelectLabel>
          {candidates
            .filter((candidate) => candidate.type === "role")
            .map((candidate) => (
              <SelectItem
                key={pageSubjectKey(candidate.type, candidate.id)}
                value={pageSubjectKey(candidate.type, candidate.id)}
              >
                {candidate.name}
              </SelectItem>
            ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
