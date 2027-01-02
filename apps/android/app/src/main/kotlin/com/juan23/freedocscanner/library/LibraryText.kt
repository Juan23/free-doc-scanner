package com.juan23.freedocscanner.library

import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.juan23.freedocscanner.R
import com.juan23.freedocscanner.scan.LibraryProblem
import com.juan23.freedocscanner.scan.Notice
import com.juan23.freedocscanner.scan.OldPdf
import com.juan23.freedocscanner.scan.UnfinishedScan

/** The line that the snackbar shows. */
@Composable
@ReadOnlyComposable
fun noticeText(notice: Notice): String = when (notice) {
    is Notice.PagesChanged -> pluralStringResource(R.plurals.library_notice_pages_changed, notice.count, notice.count)
    Notice.DefaultFilterSaved -> stringResource(R.string.library_notice_default_filter_saved)
    Notice.PdfSaved -> stringResource(R.string.library_notice_pdf_saved)
    is Notice.JpegsSaved -> pluralStringResource(R.plurals.library_notice_jpegs_saved, notice.count, notice.count)
}

@Composable
@ReadOnlyComposable
internal fun problemTitle(problem: LibraryProblem): String = when (problem) {
    LibraryProblem.ScansNotLoaded -> stringResource(R.string.library_problem_scans_not_loaded)
    LibraryProblem.ScanNotStarted -> stringResource(R.string.library_problem_scan_not_started)
    LibraryProblem.UnfinishedScanFirst -> stringResource(R.string.library_problem_unfinished_first)
    LibraryProblem.NotDiscarded -> stringResource(R.string.library_problem_not_discarded)
    LibraryProblem.NotRenamed -> stringResource(R.string.library_problem_not_renamed)
    LibraryProblem.PageNotMoved -> stringResource(R.string.library_problem_page_not_moved)
    LibraryProblem.PageNotDeleted -> stringResource(R.string.library_problem_page_not_deleted)
    LibraryProblem.ScanNotDeleted -> stringResource(R.string.library_problem_scan_not_deleted)
    LibraryProblem.PageNotRotated -> stringResource(R.string.library_problem_page_not_rotated)
    is LibraryProblem.PagesNotFiltered ->
        if (problem.pages.isEmpty()) stringResource(R.string.library_problem_filter_not_changed)
        else pluralStringResource(
            R.plurals.library_problem_pages_not_filtered,
            problem.pages.size,
            problem.pages.joinToString(),
        )
    LibraryProblem.DefaultFilterNotSaved -> stringResource(R.string.library_problem_default_filter_not_saved)
    is LibraryProblem.PdfNotSaved -> stringResource(R.string.library_problem_pdf_not_saved)
    is LibraryProblem.JpegsNotSaved ->
        pluralStringResource(R.plurals.library_problem_jpegs_not_saved, problem.remaining.size, problem.remaining.size)
}

/** Null when the title says everything. */
@Composable
@ReadOnlyComposable
internal fun problemDetail(problem: LibraryProblem, unfinished: UnfinishedScan?): String? = when (problem) {
    LibraryProblem.UnfinishedScanFirst -> when (unfinished) {
        is UnfinishedScan.Ready -> stringResource(R.string.library_problem_resume_or_discard)
        UnfinishedScan.TargetDeleted, UnfinishedScan.Unreadable -> stringResource(R.string.library_problem_discard_first)
        null -> null
    }
    is LibraryProblem.PdfNotSaved -> when (problem.oldPdf) {
        OldPdf.KEPT -> null
        OldPdf.UNCERTAIN -> stringResource(R.string.library_problem_old_pdf_uncertain)
        OldPdf.LOST -> stringResource(R.string.library_problem_old_pdf_lost)
    }
    is LibraryProblem.JpegsNotSaved ->
        if (problem.saved == 0) null
        else pluralStringResource(R.plurals.library_problem_jpegs_already_saved, problem.saved, problem.saved)
    else -> null
}
