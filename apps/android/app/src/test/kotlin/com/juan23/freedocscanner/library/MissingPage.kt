package com.juan23.freedocscanner.library

import java.io.File

/** A page with no picture. Robolectric creates a missing file when the app opens it, unless the folder is missing too. */
internal fun missingPage(name: String) = File("missing", name)
