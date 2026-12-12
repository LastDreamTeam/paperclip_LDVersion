import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "@/lib/router";
import { accessApi } from "../api/access";
import { authApi } from "../api/auth";
import { describeError } from "../api/errors";
import { QueryErrorState, useQueryView } from "../components/QueryView";
import { queryKeys } from "../lib/queryKeys";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useTranslation } from "@/i18n";

export function BoardClaimPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const params = useParams();
  const [searchParams] = useSearchParams();
  const token = (params.token ?? "").trim();
  const code = (searchParams.get("code") ?? "").trim();
  const currentPath = useMemo(
    () => `/board-claim/${encodeURIComponent(token)}${code ? `?code=${encodeURIComponent(code)}` : ""}`,
    [token, code],
  );

  const sessionQuery = useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: () => authApi.getSession(),
  });
  const statusQuery = useQuery({
    queryKey: ["board-claim", token, code],
    queryFn: () => accessApi.getBoardClaimStatus(token, code),
    enabled: token.length > 0 && code.length > 0,
  });
  const statusView = useQueryView(statusQuery);

  const claimMutation = useMutation({
    mutationFn: () => accessApi.claimBoard(token, code),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.auth.session });
      await queryClient.invalidateQueries({ queryKey: queryKeys.health });
      await queryClient.invalidateQueries({ queryKey: queryKeys.companies.all });
      await queryClient.invalidateQueries({ queryKey: queryKeys.companies.stats });
      await statusQuery.refetch();
    },
  });

  if (!token || !code) {
    return <div className="mx-auto max-w-xl py-10 text-sm text-destructive">{t("pages.boardClaim.invalidBoardClaimUrl", { defaultValue: "Invalid ownership claim URL." })}</div>;
  }

  if (statusQuery.isLoading || sessionQuery.isLoading) {
    return <div className="mx-auto max-w-xl py-10 text-sm text-muted-foreground">{t("pages.boardClaim.loadingChallenge", { defaultValue: "Loading claim challenge..." })}</div>;
  }

  if (statusView.kind === "error") {
    return (
      <div className="mx-auto max-w-xl py-10">
        <Card className="block p-6">
          <QueryErrorState
            size="panel"
            error={statusView.error}
            action="load the instance ownership claim"
            onRetry={statusView.retry}
            retrying={statusView.isFetching}
          />
        </Card>
      </div>
    );
  }

  const status = statusQuery.data;
  if (!status) {
    return <div className="mx-auto max-w-xl py-10 text-sm text-destructive">{t("pages.boardClaim.challengeUnavailable", { defaultValue: "Claim challenge unavailable." })}</div>;
  }

  if (status.status === "claimed") {
    return (
      <div className="mx-auto max-w-xl py-10">
        <Card className="block p-6">
          <h1 className="text-lg font-semibold">{t("pages.boardClaim.ownershipClaimed", { defaultValue: "Instance ownership claimed" })}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("pages.boardClaim.ownershipClaimedBody", { defaultValue: "This instance is now linked to your authenticated user." })}
          </p>
          <Button asChild className="mt-4">
            <Link to="/">{t("pages.boardClaim.openBoard", { defaultValue: "Open Paperclip" })}</Link>
          </Button>
        </Card>
      </div>
    );
  }

  if (!sessionQuery.data) {
    return (
      <div className="mx-auto max-w-xl py-10">
        <Card className="block p-6">
          <h1 className="text-lg font-semibold">{t("pages.boardClaim.signInRequired", { defaultValue: "Sign in required" })}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("pages.boardClaim.signInRequiredBody", { defaultValue: "Sign in or create an account, then return to this page to claim Instance ownership." })}
          </p>
          <Button asChild className="mt-4">
            <Link to={`/auth?next=${encodeURIComponent(currentPath)}`}>{t("pages.boardClaim.signInCreateAccount", { defaultValue: "Sign in / Create account" })}</Link>
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl py-10">
      <Card className="block p-6">
        <h1 className="text-xl font-semibold">{t("pages.boardClaim.claimBoardOwnership", { defaultValue: "Claim Instance ownership" })}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("pages.boardClaim.claimBoardOwnershipBody", { defaultValue: "This will promote your user to instance admin and migrate organization ownership access from local trusted mode." })}
        </p>

        {claimMutation.isError && ( // query-error-ok: mutation result
          <p className="mt-3 text-sm text-destructive">{describeError(claimMutation.error).body}</p>
        )}

        <Button
          className="mt-5"
          onClick={() => claimMutation.mutate()}
          disabled={claimMutation.isPending}
        >
          {claimMutation.isPending
            ? t("pages.boardClaim.claiming", { defaultValue: "Claiming…" })
            : t("pages.boardClaim.claimOwnership", { defaultValue: "Claim ownership" })}
        </Button>
      </Card>
    </div>
  );
}
