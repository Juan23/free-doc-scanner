# Waiting for the MacBook Pro

The native rewrite continues in the cloud, on the fx505 (Android) and on the m1air (iOS). These steps need the MacBook Pro. Do them in this order. Delete each line when it is done, and delete this file when it is empty.

1. **Engine quality limits.** The test photos are only in `~/Datasets/free-doc-scanner/` there. Run the engine against every limit in `AGENTS.md`, section "Test photos and acceptance gates": the training corner check, SmartDoc corners, SmartDoc perspective and DocUNet orientation. Also run `PHOTOS=<folder> ENGINE=$PWD/engine/build/release/fds_cli npx jest engine/parity`, which compares the engine with the current app on real photos. Never open or display `payroll-register.jpg`.
2. **Merge review, tests and merge** of the engine pull request. The engine has no screen, so it needs no Astra check.
3. **Astra checks** of each pull request that changes what a user sees or hears. Each pull request lists its screens, movements and sounds.
4. **Merge review, tests and merge** of the Android and iOS pull requests.
5. **Update test.** Install each new app over the current app and check that every saved scan and unfinished draft opens.
6. **Releases**, Android first. Then delete the Expo app, after both new apps are live in the stores.
