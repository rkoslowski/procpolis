add_library(procpolis_model src/world.cpp)
add_library(procpolis::model ALIAS procpolis_model)

target_include_directories(procpolis_model PUBLIC include)
target_link_libraries(procpolis_model
    PUBLIC procpolis::options procpolis::proto Boost::headers)
