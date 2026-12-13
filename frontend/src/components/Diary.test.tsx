import { render, screen, fireEvent, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { RatingScale } from "./Diary";

describe("RatingScale", () => {
  test("the control shows the numbers 1 to 5, each a button named Rate N star(s)", () => {
    render(<RatingScale value={null} onChange={() => {}} />);

    const group = screen.getByRole("group", { name: "Rating" });
    const buttons = within(group).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Rate 1 star",
      "Rate 2 stars",
      "Rate 3 stars",
      "Rate 4 stars",
      "Rate 5 stars",
    ]);
  });

  test("shows no words", () => {
    const { container } = render(<RatingScale value={3} onChange={() => {}} />);

    for (const word of ["Skip", "Meh", "Good", "Great", "Classic"]) {
      expect(container).not.toHaveTextContent(word);
    }
  });

  test("the chosen number is pressed and circled in pen; the others are not", () => {
    render(<RatingScale value={4} onChange={() => {}} />);

    const chosen = screen.getByRole("button", { name: "Rate 4 stars" });
    expect(chosen).toHaveAttribute("aria-pressed", "true");
    expect(chosen.querySelector("svg")).not.toBeNull();
    const other = screen.getByRole("button", { name: "Rate 2 stars" });
    expect(other).toHaveAttribute("aria-pressed", "false");
    expect(other.querySelector("svg")).toBeNull();
  });

  test("clicking a number reports that rating", () => {
    const onChange = vi.fn();
    render(<RatingScale value={null} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Rate 2 stars" }));

    expect(onChange).toHaveBeenCalledWith(2);
  });

  test("read-only: shows 1 to 5, circles the chosen one and reads 'Your rating: N out of 5'", () => {
    render(<RatingScale value={3} />);

    const scale = screen.getByRole("img", { name: "Your rating: 3 out of 5" });
    expect(scale).toHaveTextContent("12345");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(scale.querySelectorAll("svg")).toHaveLength(1);
  });

  test("read-only with no rating reads 'Your rating: none'", () => {
    render(<RatingScale value={null} />);

    expect(
      screen.getByRole("img", { name: "Your rating: none" })
    ).toBeInTheDocument();
  });
});
