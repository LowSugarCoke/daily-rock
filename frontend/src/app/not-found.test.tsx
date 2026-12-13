import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import NotFound from "./not-found";

// Rendered inside the app shell (root layout), so it only draws the page body.
describe("NotFound", () => {
  test("tells the reader the page is not in the diary", () => {
    render(<NotFound />);

    expect(screen.getByText("This page isn't in the diary.")).toBeVisible();
  });

  test("links back to Today", () => {
    render(<NotFound />);

    expect(screen.getByRole("link", { name: /Back to Today/ })).toHaveAttribute(
      "href",
      "/"
    );
  });
});
