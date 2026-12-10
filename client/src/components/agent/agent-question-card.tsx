import { HelpCircle } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import type { AgentQuestionItem, Question } from "@/service/agent-schemas";
import useAgentStore from "@/store/agent";

const OTHER = "__other__";

interface Draft {
  selected: string[];
  other: string;
  useOther: boolean;
}

const emptyDraft = (): Draft => ({ selected: [], other: "", useOther: false });

function buildAnswer(question: Question, draft: Draft): string {
  const parts = [...draft.selected];
  if (draft.useOther && draft.other.trim() !== "") {
    parts.push(draft.other.trim());
  }
  if (question.multiSelect) return parts.join(", ");
  if (draft.useOther) return draft.other.trim();
  return parts[0] ?? "";
}

export function AgentQuestionCard({ item }: { item: AgentQuestionItem }) {
  const answerQuestions = useAgentStore((state) => state.answerQuestions);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});

  const draftAt = (index: number) => drafts[index] ?? emptyDraft();
  const patch = (index: number, next: Partial<Draft>) =>
    setDrafts((current) => ({
      ...current,
      [index]: { ...(current[index] ?? emptyDraft()), ...next },
    }));

  if (item.answered) {
    return <p className="text-xs text-muted-foreground">Answered</p>;
  }

  const submit = () => {
    const answers: Record<string, string> = {};
    item.questions.forEach((question, index) => {
      answers[question.question] = buildAnswer(question, draftAt(index));
    });
    answerQuestions(item.id, answers);
  };

  return (
    <section
      aria-label="Question from Yukino"
      className="max-w-full min-w-0 rounded-lg border border-primary/30 bg-card px-3 py-2.5 wrap-anywhere shadow-sm sm:max-w-[85%]"
    >
      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <HelpCircle className="size-3.5 text-primary-ink" />
        Yukino needs your input
      </div>

      {item.questions.map((question, index) => (
        <QuestionRow
          key={`${item.id}_${index}`}
          question={question}
          draft={draftAt(index)}
          onChange={(next) => patch(index, next)}
        />
      ))}

      <div className="mt-2.5 flex justify-end">
        <Button size="sm" onClick={submit}>
          Submit
        </Button>
      </div>
    </section>
  );
}

interface QuestionRowProps {
  question: Question;
  draft: Draft;
  onChange: (next: Partial<Draft>) => void;
}

function QuestionRow({ question, draft, onChange }: QuestionRowProps) {
  const rowClass = (active: boolean) =>
    cn(
      "flex min-h-11 cursor-pointer items-start gap-2 rounded-md border px-2 py-2.5 transition-colors md:min-h-0 md:py-1.5",
      active
        ? "border-primary/40 bg-primary/5"
        : "border-transparent hover:bg-muted/60",
    );

  const optionLabel = (label: string, description: string) => (
    <span className="min-w-0">
      <span className="text-xs text-foreground">{label}</span>
      {description && (
        <span className="ml-1.5 text-xs text-muted-foreground">
          {description}
        </span>
      )}
    </span>
  );

  const freeText = (
    <Input
      value={draft.other}
      placeholder="Type a custom answer…"
      onFocus={() =>
        onChange({
          useOther: true,
          selected: question.multiSelect ? draft.selected : [],
        })
      }
      onChange={(event) =>
        onChange({ other: event.target.value, useOther: true })
      }
      className="h-7 min-w-0 flex-1 text-xs"
    />
  );

  return (
    <fieldset className="mt-2 min-w-0">
      <legend className="mb-1 text-xs font-medium text-foreground">
        {question.question || question.header}
        {question.multiSelect && (
          <span className="ml-1.5 font-normal text-muted-foreground">
            (select all that apply)
          </span>
        )}
      </legend>

      {question.multiSelect ? (
        <div className="flex flex-col gap-0.5">
          {question.options.map((option) => (
            <label
              key={option.label}
              className={rowClass(draft.selected.includes(option.label))}
            >
              <Checkbox
                checked={draft.selected.includes(option.label)}
                onCheckedChange={(checked) =>
                  onChange({
                    selected: checked
                      ? [...draft.selected, option.label]
                      : draft.selected.filter(
                          (label) => label !== option.label,
                        ),
                  })
                }
                className="mt-0.5"
              />
              {optionLabel(option.label, option.description)}
            </label>
          ))}
          <label className={rowClass(draft.useOther)}>
            <Checkbox
              checked={draft.useOther}
              onCheckedChange={(checked) =>
                onChange({ useOther: Boolean(checked) })
              }
              className="mt-0.5"
            />
            <span className="shrink-0 text-xs text-muted-foreground">
              Other:
            </span>
            {freeText}
          </label>
        </div>
      ) : (
        <RadioGroup
          value={draft.useOther ? OTHER : (draft.selected[0] ?? "")}
          onValueChange={(value) =>
            value === OTHER
              ? onChange({ useOther: true, selected: [] })
              : onChange({ useOther: false, selected: [String(value)] })
          }
          className="gap-0.5"
        >
          {question.options.map((option) => (
            <label
              key={option.label}
              className={rowClass(draft.selected[0] === option.label)}
            >
              <RadioGroupItem value={option.label} className="mt-0.5" />
              {optionLabel(option.label, option.description)}
            </label>
          ))}
          <label className={rowClass(draft.useOther)}>
            <RadioGroupItem value={OTHER} className="mt-0.5" />
            <span className="shrink-0 text-xs text-muted-foreground">
              Other:
            </span>
            {freeText}
          </label>
        </RadioGroup>
      )}
    </fieldset>
  );
}
