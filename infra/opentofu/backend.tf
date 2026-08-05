# ---------------------------------------------------------------------------
# State storage.
#
# Left commented because the right backend depends on where this runs — but it
# must not stay local. The state file contains the generated JWT signing keys
# and the judge token in plain text, so a local state file is three secrets
# sitting in someone's working copy.
#
# Whichever backend is chosen, it needs encryption at rest and state locking:
# two engineers applying at once with no lock is how state gets corrupted.
# ---------------------------------------------------------------------------

# terraform {
#   backend "s3" {
#     bucket         = "knjudge-tfstate"
#     key            = "production/terraform.tfstate"
#     region         = "eu-central-1"
#     encrypt        = true
#     dynamodb_table = "knjudge-tfstate-lock"
#   }
# }
